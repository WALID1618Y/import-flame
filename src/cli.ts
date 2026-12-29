#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildProfile, formatHtmlReport, formatTerminalReport } from "./report.ts";
import type { RawModuleEvent } from "./types.ts";

const HELP_TEXT = `import-flame — Profile Node.js startup & module import times

Usage:
  import-flame [options] <entry.js|mjs|cjs> [-- target-args...]

Options:
  --top <n>          Number of slowest packages/modules to display (default: 12)
  --max-ms <n>       Exit with code 1 if total wall startup exceeds <n> ms
  --format <fmt>     Output format: text | json (default: text)
  --html <path>      Write a self-contained HTML startup report to <path>
  --no-modules       Hide the individual modules table in text output
  -h, --help         Show this help message
`;

export interface ImportFlameOptions {
  readonly help: boolean;
  readonly top: number;
  readonly maxMs?: number;
  readonly format: "text" | "json";
  readonly htmlPath?: string;
  readonly showModules: boolean;
  readonly entry?: string;
  readonly entryArgs: ReadonlyArray<string>;
}

export function parseCliArgs(argv: ReadonlyArray<string>): ImportFlameOptions {
  const dashDashIdx = argv.indexOf("--");
  const head = dashDashIdx === -1 ? argv : argv.slice(0, dashDashIdx);
  const entryArgs = dashDashIdx === -1 ? [] : argv.slice(dashDashIdx + 1);

  let top = 12;
  let maxMs: number | undefined;
  let format: "text" | "json" = "text";
  let htmlPath: string | undefined;
  let showModules = true;
  let entry: string | undefined;

  for (let i = 0; i < head.length; i += 1) {
    const token = head[i]!;
    if (token === "-h" || token === "--help") {
      return { help: true, top, format, showModules, entryArgs: [] };
    }
    if (token === "--no-modules") {
      showModules = false;
      continue;
    }
    if (token.startsWith("--")) {
      const rawName = token.slice(2);
      const eqIdx = rawName.indexOf("=");
      const name = eqIdx === -1 ? rawName : rawName.slice(0, eqIdx);
      const nextVal = eqIdx === -1 ? head[++i] : rawName.slice(eqIdx + 1);
      if (nextVal === undefined) {
        throw new Error(`Flag --${name} requires a value.`);
      }
      if (name === "top") {
        top = Number(nextVal);
        if (!Number.isInteger(top) || top <= 0) {
          throw new Error(`Invalid --top value "${nextVal}".`);
        }
      } else if (name === "max-ms") {
        maxMs = Number(nextVal);
        if (!Number.isFinite(maxMs) || maxMs <= 0) {
          throw new Error(`Invalid --max-ms value "${nextVal}".`);
        }
      } else if (name === "html") {
        htmlPath = nextVal;
      } else if (name === "format") {
        if (nextVal !== "text" && nextVal !== "json") {
          throw new Error(`Unsupported --format "${nextVal}". Use text or json.`);
        }
        format = nextVal;
      } else {
        throw new Error(`Unknown option "--${name}".`);
      }
      continue;
    }
    if (entry === undefined) {
      entry = token;
    } else {
      return {
        help: false,
        top,
        ...(maxMs !== undefined ? { maxMs } : {}),
        format,
        ...(htmlPath !== undefined ? { htmlPath } : {}),
        showModules,
        entry,
        entryArgs: [...head.slice(i), ...entryArgs],
      };
    }
  }

  return {
    help: entry === undefined,
    top,
    ...(maxMs !== undefined ? { maxMs } : {}),
    format,
    ...(htmlPath !== undefined ? { htmlPath } : {}),
    showModules,
    ...(entry !== undefined ? { entry } : {}),
    entryArgs,
  };
}

function readJsonArraySafe(filePath: string): ReadonlyArray<Omit<RawModuleEvent, "packageName">> {
  if (!existsSync(filePath)) {
    return [];
  }
  const content = readFileSync(filePath, "utf8").trim();
  if (content.length === 0) {
    return [];
  }
  return JSON.parse(content) as ReadonlyArray<Omit<RawModuleEvent, "packageName">>;
}

function readJsonLinesSafe(filePath: string): ReadonlyArray<Omit<RawModuleEvent, "packageName">> {
  if (!existsSync(filePath)) {
    return [];
  }
  const content = readFileSync(filePath, "utf8").trim();
  if (content.length === 0) {
    return [];
  }
  const out: Array<Omit<RawModuleEvent, "packageName">> = [];
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      try {
        out.push(JSON.parse(trimmed) as Omit<RawModuleEvent, "packageName">);
      } catch {
        // Ignore truncated trailing line on abrupt child exit.
      }
    }
  }
  return out;
}

/**
 * Runs `node --import preload.js <entry>` and prints the startup flame report.
 */
export async function runCli(argv: ReadonlyArray<string>): Promise<number> {
  let opts: ImportFlameOptions;
  try {
    opts = parseCliArgs(argv);
  } catch (error) {
    process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n\n${HELP_TEXT}`);
    return 2;
  }

  if (opts.help || opts.entry === undefined) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }

  const absEntry = resolve(process.cwd(), opts.entry);
  if (!existsSync(absEntry)) {
    process.stderr.write(`Error: entry file not found: ${opts.entry}\n`);
    return 2;
  }

  const scratchDir = mkdtempSync(join(tmpdir(), "import-flame-"));
  const cjsLog = join(scratchDir, "cjs.json");
  const esmLog = join(scratchDir, "esm.jsonl");
  const preloadUrl = new URL("./preload.js", import.meta.url).href;

  try {
    const start = performance.now();
    const childExit = await new Promise<number>((resolveExit, rejectExit) => {
      const child = spawn(
        process.execPath,
        ["--import", preloadUrl, absEntry, ...opts.entryArgs],
        {
          stdio: ["inherit", "pipe", "pipe"],
          env: {
            ...process.env,
            IMPORT_FLAME_CJS_LOG: cjsLog,
            IMPORT_FLAME_ESM_LOG: esmLog,
          },
        },
      );
      child.stdout.on("data", (chunk: Buffer) => {
        if (opts.format === "text") {
          process.stderr.write(chunk);
        }
      });
      child.stderr.on("data", (chunk: Buffer) => {
        process.stderr.write(chunk);
      });
      child.on("error", rejectExit);
      child.on("close", (code) => resolveExit(code ?? 0));
    });

    const totalWallMs = Math.max(0.01, performance.now() - start);
    const rawEvents = [...readJsonArraySafe(cjsLog), ...readJsonLinesSafe(esmLog)];
    const profile = buildProfile(opts.entry, totalWallMs, rawEvents, dirname(absEntry));

    if (opts.htmlPath !== undefined) {
      writeFileSync(resolve(process.cwd(), opts.htmlPath), formatHtmlReport(profile), "utf8");
    }

    if (opts.format === "json") {
      process.stdout.write(`${JSON.stringify(profile, null, 2)}\n`);
    } else {
      process.stdout.write(
        `${formatTerminalReport(profile, { top: opts.top, showModules: opts.showModules })}\n`,
      );
    }

    if (childExit !== 0) {
      return childExit;
    }
    if (opts.maxMs !== undefined && profile.totalWallMs > opts.maxMs) {
      process.stderr.write(
        `import-flame: startup ${profile.totalWallMs.toFixed(1)}ms exceeded --max-ms (${opts.maxMs}ms).\n`,
      );
      return 1;
    }
    return 0;
  } finally {
    rmSync(scratchDir, { recursive: true, force: true });
  }
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
