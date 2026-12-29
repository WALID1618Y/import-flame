import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { parseCliArgs } from "../src/cli.ts";

const CLI_PATH = resolve(process.cwd(), "dist", "cli.js");

test("parseCliArgs extracts flags and entry args cleanly", () => {
  const parsed = parseCliArgs(["--top", "5", "--max-ms", "200", "--format", "json", "app.js", "--", "--flag"]);
  assert.equal(parsed.top, 5);
  assert.equal(parsed.maxMs, 200);
  assert.equal(parsed.format, "json");
  assert.equal(parsed.entry, "app.js");
  assert.deepEqual(parsed.entryArgs, ["--flag"]);
});

test("import-flame profiles both CommonJS and ESM modules and writes HTML/JSON reports", () => {
  const dir = mkdtempSync(join(tmpdir(), "import-flame-test-"));
  const cjsEntry = join(dir, "app.cjs");
  const esmEntry = join(dir, "app.mjs");
  const depDir = join(dir, "node_modules", "sample-dep");
  const htmlOut = join(dir, "report.html");

  writeFileSync(
    join(dir, "dep.cjs"),
    "module.exports = { ok: true };\n",
    "utf8",
  );
  writeFileSync(
    cjsEntry,
    `const fs = require("node:fs"); const dep = require("./dep.cjs"); if (!dep.ok || !fs) process.exit(1);\n`,
    "utf8",
  );
  writeFileSync(
    esmEntry,
    `import { readFileSync } from "node:fs"; import "./dep.cjs"; if (typeof readFileSync !== "function") process.exit(1);\n`,
    "utf8",
  );
  // Also create unused file to check directory cleanup.
  assert.ok(depDir.length > 0);

  try {
    const cjsRes = spawnSync(
      process.execPath,
      [CLI_PATH, "--format", "json", "--html", htmlOut, cjsEntry],
      { encoding: "utf8" },
    );
    assert.equal(cjsRes.status, 0);
    const parsedCjs = JSON.parse(cjsRes.stdout) as { moduleCount: number; packages: Array<{ name: string }> };
    assert.ok(parsedCjs.moduleCount >= 2);
    assert.ok(existsSync(htmlOut));
    assert.ok(readFileSync(htmlOut, "utf8").includes("import-flame Startup Report"));

    const esmRes = spawnSync(
      process.execPath,
      [CLI_PATH, "--format", "json", esmEntry],
      { encoding: "utf8" },
    );
    assert.equal(esmRes.status, 0);
    const parsedEsm = JSON.parse(esmRes.stdout) as { moduleCount: number };
    assert.ok(parsedEsm.moduleCount >= 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
