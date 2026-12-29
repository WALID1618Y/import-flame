import { relative } from "node:path";
import type { FlameProfile, ModuleNode, PackageSummary, RawModuleEvent } from "./types.ts";

/**
 * Extracts the owning npm package (`lodash`, `@babel/core`, `node:fs`, or `<app>`) from a module path.
 */
export function extractPackageName(moduleId: string, cwd = process.cwd()): string {
  if (moduleId.startsWith("node:") || (!moduleId.includes("/") && !moduleId.includes("\\"))) {
    return moduleId.startsWith("node:") ? moduleId : `node:${moduleId}`;
  }

  const unixPath = moduleId.replace(/\\/g, "/");
  const nmMarker = "/node_modules/";
  const lastNm = unixPath.lastIndexOf(nmMarker);
  if (lastNm !== -1) {
    const rest = unixPath.slice(lastNm + nmMarker.length);
    const parts = rest.split("/");
    if (parts[0]?.startsWith("@") && parts[1]) {
      return `${parts[0]}/${parts[1]}`;
    }
    if (parts[0]) {
      return parts[0];
    }
  }

  const rel = relative(cwd, moduleId).replace(/\\/g, "/");
  if (!rel.startsWith("..") && rel.length > 0) {
    return "<project>";
  }
  return "<external>";
}

/**
 * Aggregates raw CJS & ESM events into per-package and per-module startup rankings.
 */
export function buildProfile(
  entry: string,
  totalWallMs: number,
  rawEvents: ReadonlyArray<Omit<RawModuleEvent, "packageName">>,
  cwd = process.cwd(),
): FlameProfile {
  const events: RawModuleEvent[] = rawEvents.map((ev) => ({
    ...ev,
    packageName: extractPackageName(ev.id, cwd),
  }));

  const pkgStats = new Map<string, { files: Set<string>; selfMs: number; totalMs: number }>();
  const depthById = new Map<string, number>();

  for (const ev of events) {
    const parentDepth = ev.parentId !== undefined ? (depthById.get(ev.parentId) ?? 0) : -1;
    const depth = parentDepth + 1;
    depthById.set(ev.id, depth);

    const prev = pkgStats.get(ev.packageName);
    if (!prev) {
      pkgStats.set(ev.packageName, {
        files: new Set([ev.id]),
        selfMs: ev.selfMs,
        totalMs: ev.totalMs,
      });
    } else {
      prev.files.add(ev.id);
      prev.selfMs += ev.selfMs;
      prev.totalMs += ev.totalMs;
    }
  }

  const trackedSelfMs = events.reduce((sum, ev) => sum + ev.selfMs, 0);
  const denominator = Math.max(totalWallMs, trackedSelfMs, 0.001);

  const packages: PackageSummary[] = [...pkgStats.entries()]
    .map(([name, stat]) => ({
      name,
      files: stat.files.size,
      selfMs: Number(stat.selfMs.toFixed(2)),
      totalMs: Number(stat.totalMs.toFixed(2)),
      sharePct: Number(((stat.selfMs / denominator) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.selfMs - a.selfMs);

  const slowestModules: ModuleNode[] = [...events]
    .sort((a, b) => b.selfMs - a.selfMs)
    .map((ev) => ({
      id: formatModuleDisplayPath(ev.id, cwd),
      packageName: ev.packageName,
      kind: ev.kind,
      totalMs: Number(ev.totalMs.toFixed(2)),
      selfMs: Number(ev.selfMs.toFixed(2)),
      depth: depthById.get(ev.id) ?? 0,
    }));

  return {
    entry,
    nodeVersion: process.version,
    totalWallMs: Number(totalWallMs.toFixed(2)),
    trackedSelfMs: Number(trackedSelfMs.toFixed(2)),
    moduleCount: new Set(events.map((e) => e.id)).size,
    packages,
    slowestModules,
    events,
  };
}

function formatModuleDisplayPath(id: string, cwd: string): string {
  if (id.startsWith("node:")) {
    return id;
  }
  const unix = id.replace(/\\/g, "/");
  const idx = unix.lastIndexOf("/node_modules/");
  if (idx !== -1) {
    return unix.slice(idx + "/node_modules/".length);
  }
  const rel = relative(cwd, id).replace(/\\/g, "/");
  return rel.startsWith("..") ? unix : rel;
}

function renderBar(value: number, max: number, width = 18): string {
  if (max <= 0 || value <= 0) {
    return "░".repeat(width);
  }
  const filled = Math.max(1, Math.min(width, Math.round((value / max) * width)));
  return "█".repeat(filled) + "░".repeat(width - filled);
}

/**
 * Formats a clean terminal flame report for startup latency & slowest packages/modules.
 */
export function formatTerminalReport(
  profile: FlameProfile,
  options: { readonly top?: number; readonly showModules?: boolean } = {},
): string {
  const top = options.top ?? 12;
  const lines: string[] = [
    `import-flame — ${profile.entry} | ${profile.totalWallMs.toFixed(1)}ms wall (${profile.trackedSelfMs.toFixed(1)}ms tracked imports, ${profile.moduleCount} modules, Node ${profile.nodeVersion})`,
    "",
  ];

  if (profile.packages.length === 0) {
    lines.push("No dynamically imported user/dependency modules were recorded.");
    return lines.join("\n");
  }

  lines.push("Slowest packages (self time):");
  const topPackages = profile.packages.slice(0, top);
  const maxPkgMs = topPackages[0]?.selfMs ?? 0;
  const pkgWidth = Math.min(30, Math.max(10, ...topPackages.map((p) => p.name.length)));

  for (const pkg of topPackages) {
    const label = pkg.name.length > pkgWidth ? `${pkg.name.slice(0, pkgWidth - 1)}…` : pkg.name.padEnd(pkgWidth);
    const bar = renderBar(pkg.selfMs, maxPkgMs, 16);
    const msStr = `${pkg.selfMs.toFixed(1)}ms`.padStart(8);
    const pctStr = `${pkg.sharePct.toFixed(1)}%`.padStart(6);
    lines.push(`  ${label}  ${bar}  ${msStr} (${pctStr})  ${pkg.files} files`);
  }

  if (options.showModules ?? true) {
    const topMods = profile.slowestModules.slice(0, Math.min(top, 8));
    lines.push("");
    lines.push("Slowest individual modules:");
    const modWidth = Math.min(44, Math.max(12, ...topMods.map((m) => m.id.length)));
    for (const mod of topMods) {
      const label = mod.id.length > modWidth ? `…${mod.id.slice(-(modWidth - 1))}` : mod.id.padEnd(modWidth);
      lines.push(
        `  [${mod.kind}] ${label}  ${mod.selfMs.toFixed(1).padStart(7)}ms self  (${mod.totalMs.toFixed(1)}ms total)`,
      );
    }
  }

  return lines.join("\n");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Generates a self-contained zero-dependency HTML startup breakdown report.
 */
export function formatHtmlReport(profile: FlameProfile): string {
  const maxPkgMs = profile.packages[0]?.selfMs ?? 1;
  const rows = profile.packages
    .map((pkg) => {
      const widthPct = Math.max(1, Math.round((pkg.selfMs / maxPkgMs) * 100));
      return `<tr>
  <td><code>${escapeHtml(pkg.name)}</code></td>
  <td>${pkg.files}</td>
  <td>${pkg.selfMs.toFixed(2)} ms</td>
  <td>${pkg.sharePct.toFixed(1)}%</td>
  <td><div class="bar-bg"><div class="bar" style="width:${widthPct}%"></div></div></td>
</tr>`;
    })
    .join("\n");

  const modRows = profile.slowestModules
    .slice(0, 40)
    .map(
      (mod) => `<tr>
  <td>${escapeHtml(mod.kind.toUpperCase())}</td>
  <td><code>${escapeHtml(mod.id)}</code></td>
  <td><code>${escapeHtml(mod.packageName)}</code></td>
  <td>${mod.selfMs.toFixed(2)} ms</td>
  <td>${mod.totalMs.toFixed(2)} ms</td>
</tr>`,
    )
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>import-flame — ${escapeHtml(profile.entry)}</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; margin: 2rem auto; max-width: 980px; padding: 0 1rem; background: #0f172a; color: #e2e8f0; }
  h1, h2 { color: #f8fafc; }
  .meta { color: #94a3b8; margin-bottom: 1.5rem; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 2rem; font-size: 0.9rem; }
  th, td { text-align: left; padding: 0.5rem 0.75rem; border-bottom: 1px solid #1e293b; }
  th { color: #94a3b8; font-weight: 600; }
  .bar-bg { width: 180px; height: 10px; background: #1e293b; border-radius: 5px; overflow: hidden; }
  .bar { height: 100%; background: linear-gradient(90deg, #f97316, #ef4444); }
  code { color: #38bdf8; }
</style>
</head>
<body>
<h1>import-flame Startup Report</h1>
<p class="meta">Entry: <code>${escapeHtml(profile.entry)}</code> · Wall: <strong>${profile.totalWallMs.toFixed(1)} ms</strong> · Tracked imports: <strong>${profile.trackedSelfMs.toFixed(1)} ms</strong> · Modules: <strong>${profile.moduleCount}</strong> · Node ${escapeHtml(profile.nodeVersion)}</p>
<h2>Slowest Packages</h2>
<table>
  <thead><tr><th>Package</th><th>Files</th><th>Self Time</th><th>Share</th><th>Chart</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
<h2>Slowest Individual Modules (Top 40)</h2>
<table>
  <thead><tr><th>Kind</th><th>Module</th><th>Package</th><th>Self Time</th><th>Inclusive</th></tr></thead>
  <tbody>${modRows}</tbody>
</table>
</body>
</html>
`;
}
