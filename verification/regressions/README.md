# Commit-to-behavior regression audit

The [commit table](commit-behaviors.tsv) covers the 134 fix-title commits among 340 non-merge commits reachable from `ae8dda029c539c56add8c52efa367b45ac9865fc`. It also records 86 other commits surfaced by a screen of the remaining 206 subjects and a scan of their bodies for fix and regression terms. These include small corrective commits and larger feature commits with specific corrective changes. The remaining 120 subjects have no audit row. That screen leaves their diffs unreviewed for completeness. The 222 merge commits and commits after the baseline are outside the historical inventory. Tests added after the baseline can supply current evidence.

The initial candidate set comes from the same subject rule used for the earlier `history.tsv`. The earlier `property-map.tsv` supplied leads for specific assertions. The [44-issue audit](../../tests/HISTORICAL-REGRESSIONS.md) covers a separate GitHub label snapshot and includes browser run status. The [invariant inventory](../invariants/scope.json) describes proofs and counterexamples with their own boundaries. None of those sources adds a commit or establishes a test mapping by itself.

| Selection | Audited | Quantified | Example | Retired | Unresolved | Multi-fix |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Fix title | 134 | 31 | 87 | 6 | 10 | 33 |
| Additional | 86 | 19 | 48 | 3 | 16 | 37 |

Each row describes the behavior and records any known limits. For current tests the evidence column uses `path#text`, with paths relative to `tests/` and text taken from the test title, helper, or relevant assertion. `git:<sha>` identifies a historical removal. Multiple references use ` | ` as a separator. A dash marks missing evidence.

- **Quantified** records at least one current assertion over a generated or enumerated input set. The row describes the part of the original change the check covers.
- **Example** records an assertion for a concrete scenario or a few selected fixtures.
- **Retired** records a removed product path. The evidence refers to the removal commit.
- **Unresolved** records an outcome with no direct current assertion identified.

The table reports the strongest mapped evidence for each row. A multi-fix row can also contain unresolved or retired behaviors. Counts represent commits, including separate SHAs for repeated fixes, and can share a single test. The quantified category describes the test structure. Browser, database, and other existing tests in the table were inspected as source for this pass. The focused credit deduction test was executed locally.

## Verification commands

From the repository root, run the inventory and source-reference check.

```sh
python3 verification/regressions/check-commit-behaviors.py
```

The checker regenerates the non-merge history and candidate set from Git. It checks unique full SHAs, candidate coverage, and whether cited test text and retirement commits still resolve. The checker does not validate the semantics of a test or execute it. To reproduce the secondary metadata screen, read the subjects and bodies in this output.

```sh
git log --no-merges --format='%h %s%n%b' ae8dda029c539c56add8c52efa367b45ac9865fc
```

Run the credit deduction property with the workspace's installed `tsx`.

```sh
~/.local/bin/fumiao-test node --import tsx --test --test-concurrency=1 tests/advanced/credit-deduction-boundary.test.ts
```

The test keeps total credit fixed for each amount and varies held credit around the deduction boundary. It checks the form's exact balance preview and the signed submission amount at six deduction amounts, with available credit one trillionth below, exactly at, and one trillionth above each amount. A scratch copy that used the rounded numeric balance failed at the million-credit boundary. The check covers client-side preview and validation, with ledger settlement outside its scope.

For a prepared checkout with no installed dependencies, set `FUMIAO_TSX` to the absolute path of an existing `tsx` executable. This is the test command used in that setup.

```sh
~/.local/bin/fumiao-test sh -c '
  set -eu
  scratch=$(mktemp -d "$TMPDIR/fumiao.XXXXXX")
  trap '"'"'rm -r "$scratch"'"'"' EXIT
  node -e '"'"'
    const fs = require("node:fs");
    fs.writeFileSync(process.argv[1], JSON.stringify({
      compilerOptions: { baseUrl: process.cwd(), paths: {
        "@fumiao/plugin-sdk/credit-amount.js": ["packages/plugin-sdk/src/credit-amount.ts"]
      } }
    }));
  '"'"' "$scratch/tsconfig.json"
  "$FUMIAO_TSX" --tsconfig "$scratch/tsconfig.json" --test --test-concurrency=1 tests/advanced/credit-deduction-boundary.test.ts
'
```
