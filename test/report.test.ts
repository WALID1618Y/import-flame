import assert from "node:assert/strict";
import test from "node:test";
import {
  buildProfile,
  extractPackageName,
  formatHtmlReport,
  formatTerminalReport,
} from "../src/report.ts";

test("extractPackageName detects standard, scoped, builtin, and local modules", () => {
  assert.equal(extractPackageName("node:fs"), "node:fs");
  assert.equal(extractPackageName("path"), "node:path");
  assert.equal(
    extractPackageName("/app/node_modules/lodash/debounce.js", "/app"),
    "lodash",
  );
  assert.equal(
    extractPackageName("/app/node_modules/@scope/pkg/dist/index.js", "/app"),
    "@scope/pkg",
  );
  assert.equal(extractPackageName("/app/src/cli.js", "/app"), "<project>");
});

test("buildProfile aggregates packages accurately and renders terminal & HTML reports", () => {
  const profile = buildProfile(
    "src/index.js",
    100,
    [
      { id: "node:fs", kind: "cjs", totalMs: 12, selfMs: 12, order: 1 },
      {
        id: "/proj/node_modules/slow-pkg/index.js",
        kind: "cjs",
        totalMs: 60,
        selfMs: 45,
        order: 2,
      },
      {
        id: "/proj/node_modules/slow-pkg/helper.js",
        parentId: "/proj/node_modules/slow-pkg/index.js",
        kind: "cjs",
        totalMs: 15,
        selfMs: 15,
        order: 3,
      },
    ],
    "/proj",
  );

  assert.equal(profile.moduleCount, 3);
  assert.equal(profile.packages[0]?.name, "slow-pkg");
  assert.equal(profile.packages[0]?.files, 2);
  assert.equal(profile.packages[0]?.selfMs, 60);

  const textOut = formatTerminalReport(profile);
  assert.ok(textOut.includes("slow-pkg"));
  assert.ok(textOut.includes("slow-pkg/index.js"));

  const htmlOut = formatHtmlReport(profile);
  assert.ok(htmlOut.includes("import-flame Startup Report"));
  assert.ok(htmlOut.includes("<code>slow-pkg</code>"));
});
