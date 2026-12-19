<div align="center">

# Schema Shift

**Preview a database migration as a sequence of consequences, not a block of SQL.**

[![License: MIT](https://img.shields.io/badge/license-MIT-2f6f4e?style=flat-square)](LICENSE)
![Node 22+](https://img.shields.io/badge/node-%3E%3D22-43853d?style=flat-square&logo=node.js&logoColor=white)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-555?style=flat-square)

</div>

A migration file tells you what will run. It does not warn you that removing an enum value can strand rows that still use it, or that making a column `NOT NULL` will fail on existing nulls. Schema Shift compares two schema snapshots and lists the consequences in order, each with its evidence, a confidence level and a practical next step.

## What it does

- Compares two PostgreSQL schema snapshots and produces an ordered change plan that comes out the same every time
- Rates every risk by severity and confidence, with the evidence and what to do next
- Catches tightened and loosened nullability
- Reports enum values added, removed, reordered or emptied
- Tells built-in type spellings apart from quoted or user-defined types
- Writes text, Markdown or JSON

## Quick start

Requires Node.js 22 or newer. No `npm install` needed.

```sh
git clone https://github.com/REllwood/Schema-Shift.git
cd Schema-Shift
npm start -- fixtures/current.json fixtures/proposed.json
```

For a report you can paste into a pull request:

```sh
npm start -- fixtures/current.json fixtures/proposed.json --format markdown
```

`fixtures/current.json` shows the snapshot format. Run `npm start -- --help` for all options.

## Status

v0.1 compares JSON schema snapshots. It does not read migration SQL or connect to a database, and it never calls a migration safe. Next up are MySQL support and adapters that read schemas from ORMs.

## Development

```sh
npm test        # schema and diff tests
npm run check   # tests plus syntax checks
```

## License

[MIT](LICENSE)
