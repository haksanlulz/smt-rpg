# Contributing

Thank you for helping improve the system. Bug reports, rules questions and pull requests are all welcome.

## Reporting a bug

Open an issue on the [issue tracker](https://github.com/haksanlulz/smt-rpg/issues) with:
- your Foundry version and the system version
- what you did, what you expected, and what happened
- any errors from the browser console (F12)
- the rulebook page, when the issue is about a rule

## Development setup

The system is plain JavaScript ES modules and runs straight from source.

1. Clone the repository into your Foundry data folder as `Data/systems/smt-rpg`.
2. Restart Foundry and create a world with the system.
3. Edit a file and refresh the browser (F5) to load the change. A change to `system.json` takes effect after returning to Setup and launching the world again.

## Tests

The test suite runs in Node.js 20 or later:

```
node test/run-tests.mjs
```

Each `test/*.test.mjs` file is a standalone suite, and you can run one directly, for example `node test/fusion-chart.test.mjs`. Every pull request runs the full suite in CI.

## Pull requests

- Keep each pull request to one change, with a test that shows it working.
- Cite the rulebook page (printed folio, v1.2 printing) for any rule you implement or change.
- Put user-facing text in `lang/en.json`.
- Where the book leaves a choice to the GM, add a Table Ruling with a setting and an entry in [RULINGS.md](RULINGS.md).

## Rulebook content

The compendiums are built from each user's own rulebook PDF by the importer. Contributions carry code, rules logic and short page citations; the book's text and artwork stay with the book.
