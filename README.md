# import-flame

[![CI](https://github.com/WALID1618Y/import-flame/actions/workflows/ci.yml/badge.svg)](https://github.com/WALID1618Y/import-flame/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/import-flame)](https://www.npmjs.com/package/import-flame)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)

Zero-dependency Node.js startup & module import profiler. Run one command on your CLI or server entrypoint to see **which npm packages and files slow down boot time**.

## Quick Start

```bash
npx import-flame ./dist/cli.js -- --help
```

Example terminal output:

```text
import-flame — ./dist/cli.js | 184.2ms wall (122.4ms tracked imports, 42 modules, Node v22.13.0)

Slowest packages (self time):
  heavy-pkg       ████████████████    82.4ms ( 44.7%)  19 files
  node:fs         █████░░░░░░░░░░░    24.1ms ( 13.1%)  2 files
  <project>       ███░░░░░░░░░░░░░    15.9ms (  8.6%)  8 files

Slowest individual modules:
  [cjs] heavy-pkg/dist/parser.js            51.2ms self  (68.4ms total)
  [esm] dist/cli.js                         14.3ms self  (14.3ms total)
```

## Export Standalone HTML Report or Enforce CI Budgets

```bash
# Write a dark-mode interactive breakdown table & bar chart to boot.html
npx import-flame --html boot.html ./dist/index.js

# Fail CI if CLI cold start exceeds 300ms
npx import-flame --max-ms 300 --format json ./dist/cli.js
```

## License

[MIT](LICENSE) © 2026 WALID1618Y
