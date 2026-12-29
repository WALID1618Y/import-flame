import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

interface LoadContext {
  readonly format?: string;
  readonly importAttributes?: Record<string, string>;
}

interface LoadResult {
  readonly format: string;
  readonly shortCircuit?: boolean;
  readonly source?: string | ArrayBuffer | Uint8Array;
}

type NextLoad = (url: string, context: LoadContext) => Promise<LoadResult>;

let esmOrder = 0;

function normalizeModuleId(url: string): string {
  if (url.startsWith("file://")) {
    try {
      return fileURLToPath(url);
    } catch {
      return url;
    }
  }
  return url;
}

const SELF_URLS = new Set([
  import.meta.url,
  new URL("./preload.js", import.meta.url).href,
]);

/**
 * Node ESM customization loader hook measuring module load/transform latency.
 */
export async function load(
  url: string,
  context: LoadContext,
  nextLoad: NextLoad,
): Promise<LoadResult> {
  const start = performance.now();
  const result = await nextLoad(url, context);
  const elapsed = performance.now() - start;

  const logPath = process.env.IMPORT_FLAME_ESM_LOG;
  if (logPath && !SELF_URLS.has(url)) {
    esmOrder += 1;
    const line = JSON.stringify({
      id: normalizeModuleId(url),
      kind: "esm",
      totalMs: elapsed,
      selfMs: elapsed,
      order: esmOrder,
    });
    try {
      appendFileSync(logPath, `${line}\n`, "utf8");
    } catch {
      // Ignore write failures when parent exits early.
    }
  }

  return result;
}
