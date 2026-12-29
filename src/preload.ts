import { writeFileSync } from "node:fs";
import { createRequire, register } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

interface InternalModuleStatic {
  _load?: (request: string, parent: { id?: string } | null | undefined, isMain: boolean) => unknown;
  _resolveFilename?: (
    request: string,
    parent: { id?: string } | null | undefined,
    isMain: boolean,
  ) => string;
}

interface ActiveFrame {
  readonly id: string;
  readonly parentId?: string;
  readonly startedAt: number;
  childMs: number;
}

interface CapturedCjsEvent {
  readonly id: string;
  readonly parentId?: string;
  readonly kind: "cjs";
  readonly totalMs: number;
  readonly selfMs: number;
  readonly order: number;
}

const esmLogPath = process.env.IMPORT_FLAME_ESM_LOG;
const cjsOutPath = process.env.IMPORT_FLAME_CJS_LOG;

if (esmLogPath) {
  try {
    register("./esm-loader.js", import.meta.url);
  } catch {
    // Continue with CJS instrumentation if register is unavailable in a nested context.
  }
}

if (cjsOutPath) {
  const require = createRequire(import.meta.url);
  const ModuleClass = require("node:module") as InternalModuleStatic;
  const originalLoad = ModuleClass._load;
  const originalResolve = ModuleClass._resolveFilename;

  if (typeof originalLoad === "function") {
    const stack: ActiveFrame[] = [];
    const seen = new Set<string>();
    const events: CapturedCjsEvent[] = [];
    let order = 0;

    const selfDir = dirname(fileURLToPath(import.meta.url));
    const preloadFile = join(selfDir, "preload.js");
    const loaderFile = join(selfDir, "esm-loader.js");

    ModuleClass._load = function patchedLoad(
      request: string,
      parent: { id?: string } | null | undefined,
      isMain: boolean,
    ): unknown {
      let resolvedId = request;
      if (typeof originalResolve === "function" && !request.startsWith("node:")) {
        try {
          resolvedId = originalResolve.call(this, request, parent, isMain);
        } catch {
          resolvedId = request;
        }
      }

      // Skip already-cached requires and our own preload/loader helper files.
      if (seen.has(resolvedId) || resolvedId === preloadFile || resolvedId === loaderFile) {
        return originalLoad.call(this, request, parent, isMain);
      }

      seen.add(resolvedId);
      const parentFrame = stack[stack.length - 1];
      const frame: ActiveFrame = {
        id: resolvedId,
        ...(parentFrame !== undefined
          ? { parentId: parentFrame.id }
          : parent?.id !== undefined
            ? { parentId: parent.id }
            : {}),
        startedAt: performance.now(),
        childMs: 0,
      };
      stack.push(frame);

      try {
        return originalLoad.call(this, request, parent, isMain);
      } finally {
        stack.pop();
        const totalMs = Math.max(0, performance.now() - frame.startedAt);
        const selfMs = Math.max(0, totalMs - frame.childMs);
        if (parentFrame !== undefined) {
          parentFrame.childMs += totalMs;
        }
        order += 1;
        events.push({
          id: frame.id,
          ...(frame.parentId !== undefined ? { parentId: frame.parentId } : {}),
          kind: "cjs",
          totalMs,
          selfMs,
          order,
        });
      }
    };

    process.on("exit", () => {
      try {
        writeFileSync(cjsOutPath, JSON.stringify(events), "utf8");
      } catch {
        // Ignore write errors during abnormal shutdown.
      }
    });
  }
}
