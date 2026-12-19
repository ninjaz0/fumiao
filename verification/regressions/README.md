# Commit-to-behavior regression audit

The [commit table](commit-behaviors.tsv) records 234 non-merge and seven merge commits reachable from `ae8dda029c539c56add8c52efa367b45ac9865fc`. Tests added after that baseline can supply current evidence.

The first pass recorded all 134 fix-title commits and 86 additional commits found through subjects and bodies. The second pass screened the diffs of the other 120 commits and added 14 rows. It used parent diffs for modified behavior, including quieter fixes in performance, refactoring and feature commits. Test-only changes, feature additions without a traced correction, and behavior-preserving moves have no new row. For example, `0533a325` adds poster-style assertions, `3c89f879` adds a 16-frame workflow, and `fb4a5c2f` moves the existing nine-reference and 12,000-character rules to shared helpers.

Of the 106 remaining non-merge commits, 103 had an ordinary patch screen without a separately mapped fix. The three bulk commits have tree-level provenance. `d3fabe36` imports the application in one commit after the initial repository tree. `9001690a` replaces the tree with a deployed snapshot and `7c880015` restores exactly the tree from before that sync. The local history is complete back to the repository root. Fix-by-fix ancestry in the imported application, deployed snapshot, dependency releases, and upstream provider services is unavailable in this checkout.

For the 222 two-parent merges, the union of combined diffs and remerge diffs flagged 126 merges. Ninety-six produced no candidate paths. Fifty-five of the 126 touched only paths outside `apps/`, `packages/`, `plugins/` and `migrations/` in these views. The 71 remaining candidates included branch composition, conflict resolutions, and edits introduced by the merge. The table credits seven merge-only changes. The other 64 source candidates lack a separately mapped merge-only fix. The patch screen leaves semantic interactions across independently changed paths and larger resolutions open.

The merge screen checks the recorded outcome against both parents and the synthetic remerge. A line in both-parent output can still carry one parent's behavior after reformatting. For example, `09050760` retains the parent's export-error clearing after an API refactor, and `4f2d4705` retains the migration validator and audit choices from `882f6bc3`. The table credits those parent fixes through their existing rows. In `854bc7c3`, the resolution adds a new management guard to previews opened from multi-select. In `4ae6b350`, it adds team scope selection to the model-settings link. Both have direct current assertions.

The initial candidate set comes from the same subject rule used for the earlier `history.tsv`. The earlier `property-map.tsv` supplied leads for specific assertions. The [44-issue audit](../../tests/HISTORICAL-REGRESSIONS.md) covers a separate GitHub label snapshot and includes browser run status. The [invariant inventory](../invariants/scope.json) describes proofs and counterexamples with their own boundaries. None of those sources adds a commit or establishes a test mapping by itself.

| Selection | Audited | Quantified | Example | Retired | Unresolved | Multi-fix |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Fix title | 134 | 41 | 87 | 6 | 0 | 33 |
| Additional | 86 | 30 | 53 | 3 | 0 | 37 |
| Diff screen | 14 | 6 | 8 | 0 | 0 | 5 |
| Merge resolution | 7 | 1 | 6 | 0 | 0 | 4 |
| Total | 241 | 78 | 154 | 9 | 0 | 79 |

Each row describes the behavior and records any known limits. For current tests the evidence column uses `path#text`, with paths relative to `tests/` and text taken from the test title, helper, or relevant assertion. `git:<sha>` identifies a historical removal. Multiple references use ` | ` as a separator. A dash marks missing evidence.

- **Quantified** records at least one current assertion over a generated or enumerated input set. The row describes the part of the original change the check covers.
- **Example** records an assertion for a concrete scenario or a few selected fixtures.
- **Retired** records a removed product path. The evidence refers to the removal commit.
- **Unresolved** records an outcome with no direct current assertion identified.

Three later direct checks cover 250 option-menu geometry inputs, 27 post-submit draft resets, and 12 sequences of audio drafts handed off twice to video. These ran against the product functions with the standalone Node test runner.

The table reports the strongest mapped evidence for each row. A multi-fix row can also contain unresolved or retired behaviors. Counts represent commits and can share a test. Quantified describes the scope of the inspected assertions. It does not represent a fresh execution or full coverage of a commit. The platform suite at `bc299212` passed all 996 tests with PostgreSQL 18.7 and Redis 8.10.3. It exercised the six archive request orders with exact ticket manifests, including repeated shots and first-occurrence deduplication for library downloads.

The focused follow-up ran five new tests and promoted five rows to quantified. The tests render the canvas and director prompts, the draft-length notice, and the Studio queue. They also exercise the initial chat loader and Studio startup diagnostic with synthetic responses. Each test failed in a scratch copy that restored the historical behavior. Existing fixtures supply two more quantified rows for restored canvas draft conflicts and address classification, and two example rows for director copy and export boundaries and settled revenue. Those four fixtures were inspected. The [recent commit screen](recent-commit-screen.md) records the commits after the frozen baseline and the separate local #253 branch.

For `dc5e41e7` the ESLint fixture applies the repository resolver and boundary rule from a package that declares the imported sibling. An unresolved-import diagnostic distinguishes a missing file from a forbidden relative path. The check detects removing either the `.js` to TypeScript alias or the workspace boundary. For `1a6b364a`, the retained production builds at `405842b3` and `34069209` (BUILD_ID `6nU9nS_eu3dT5kDdHQg3U` for the latter) trace the Studio route to a chunk containing Library, library-selection and the public asset-limits module. The source map entries in the latter match its Git blobs byte for byte. Chromium exercised the 200-item control on the separate combined build `1ab77ba1`.

For `16c24309`, 24 server-rendered Settings cases vary the old and published GPU page lists, duplicate titles, role and requested route. They check the current navigation item, labels, visible profile or public page, and the saved option on the extension form. Removing title disambiguation or GPU alias resolution in separate copies breaks the assertions. GPU requests and clicks after hydration require browser coverage. For `198681c0`, the shot marker property exercises all four combinations of inline and standalone copies with no preference or either recorded line. It checks exact markdown, fresh IDs for the detached copies, and a stable second pass.

For `058983e4` and `6788f096`, the released workspace notes program runs against a synthetic host that enforces the per-key UTF-8 value limit and installation key count. The tests check returned notices, rendered notes and actions, and stored note identities through migration and deletion. Inputs cross the 32-call, 200-row, 2,000-key and 262,144-byte boundaries. SQL rollback and the aggregate installation byte limit require separate checks. [Packaged notes tests](../../tests/advanced/example-extension.test.ts)

## Follow-up on the 13 unresolved rows

The production build at `b211821e` (BUILD_ID `Pgwd7iFiNQXUdI6WEo0dx`) ran in Chromium with synthetic Studio fixtures and the local test additions. Three rows now have enumerated checks covering all seven marketing menu rows, the three empty asset types plus favorites, and 12 workspace budget configurations. The other ten have examples. The budget check runs directly against the policy with the database fixture. The remaining gaps in each multi-fix commit are recorded in the table.

In a scratch copy, restoring the old styles changed the rendered menu width, mention visibility, menu and composer timing, and editor alert background. Removing the dialog and drawer safeguards changed initial focus or lost a reopened drawer. Releasing successful upload receipts after dismissal added nodes to closed image, frame-study, crop and clip edits. Other controls exposed a missing delete button, multi-select on empty views and a JSON payment error on browser navigation. Bypassing the execution-time cap check while retaining the setup check let an enabled zero cap through. These controls restore individual behaviors on the current codebase.

The 187-node drag uses one synthetic PNG and one MP4 repeatedly. Chromium checks four positions before mouse release, the 12 visible nodes and the saved document. Restoring the old loaded-image rule mounted all 187 nodes. This check measures one interactive drag. Frame times, distinct large assets and a general freeze threshold remain unmeasured.

## Verification commands

From the repository root, run the inventory and source-reference check. The examples use a local wrapper for temporary storage. On other machines, omit `~/.local/bin/fumiao-test` and use an isolated test environment.

```sh
~/.local/bin/fumiao-test python3 verification/regressions/check-commit-behaviors.py
```

In CI, `pnpm test` includes the [budget policy](../../tests/advanced/authz-tokens-mcp-and-agent-policy.test.ts) and [composer](../../tests/advanced/studio-prompt-state.test.ts) tests. `pnpm test:studio` runs the browser checks through the [Studio manifest](../../scripts/studio-suites.ts).

To reproduce just this follow-up and the [15 browser checks](../../tests/HISTORICAL-REGRESSIONS.md), use the Studio prerequisites in [README section 5](../../README.md#development), with `PG_BINDIR` and `REDIS_SERVER` pointing to local PostgreSQL 18 and Redis 8 binaries. Each browser file below starts its own isolated services.

```sh
~/.local/bin/fumiao-test pnpm build
~/.local/bin/fumiao-test pnpm exec tsx --test --test-concurrency=1 tests/advanced/authz-tokens-mcp-and-agent-policy.test.ts
~/.local/bin/fumiao-test pnpm exec tsx --test --test-concurrency=1 tests/advanced/studio-prompt-state.test.ts
for suite in canvas-replace-cancel guest-auth studio-plugin-grid; do
  ~/.local/bin/fumiao-test pnpm exec tsx --test "tests/integration/$suite-browser.ts" || exit 1
done
for suite in studio-view-motion canvas-dialog-error canvas-delete canvas-escape asset-preview-name library-initial-tab legacy-gpu-models; do
  ~/.local/bin/fumiao-test pnpm exec tsx "tests/integration/$suite-browser.ts" || exit 1
done
```

```sh
~/.local/bin/fumiao-test node --import tsx --test --test-concurrency=1 --test-name-pattern='Studio routes GPU|copied shot markers' tests/advanced/settings-tabs.test.ts tests/advanced/historical-properties.test.ts
```

```sh
~/.local/bin/fumiao-test node --import tsx --test --test-concurrency=1 tests/advanced/workspace-boundaries.test.ts tests/advanced/studio-library-selection.test.ts
```

Run the five follow-up tests in a checkout with workspace dependencies installed.

```sh
~/.local/bin/fumiao-test node --import tsx --test --test-isolation=none --test-concurrency=1 \
  tests/advanced/chat-workspace-behavior.test.ts \
  tests/advanced/studio-queue-actions.test.ts \
  tests/advanced/studio-startup-guidance.test.ts
```

The checker regenerates the frozen non-merge and merge history from Git. It checks unique full SHAs, coverage of every fix-title candidate, and resolution of the test references and retirement SHAs. Its counts reflect the table. Use the commands below to reproduce the original 120-commit set and the merge candidate counts. The merge summary prints combined, remerge, union, and source-path counts in that order.

```sh
base=ae8dda029c539c56add8c52efa367b45ac9865fc
comm -23 <(git rev-list --no-merges "$base" | sort) \
  <(git show aabbb7e5:verification/regressions/commit-behaviors.tsv |
    awk 'NR > 1 {print $1}' | sort)

for mode in combined remerge; do
  git log --merges --diff-merges="$mode" --format="@ $mode %H" --name-only "$base"
done | awk '
  /^@ / {mode=$2; sha=$3; next}
  NF {found[mode,sha]=1; union[sha]=1}
  /^(apps|packages|plugins|migrations)\// {source[sha]=1}
  END {
    for (k in found) {split(k, key, SUBSEP); count[key[1]]++}
    for (k in union) candidates++
    for (k in source) production++
    print count["combined"], count["remerge"], candidates, production
  }'

git show --cc 854bc7c3
git show --remerge-diff 854bc7c3
git rev-parse '9001690a^1^{tree}' '7c880015^{tree}'
```

Run the archive property in a prepared checkout with the test database fixture. Set `TEST_DATABASE_URL` to a dedicated local PostgreSQL service to use it in place of in-memory PGlite. The test compares exact ticket manifests across all six length-three orders containing both videos and checks ticket ownership. For shot packs every shot keeps its position. For the library only the first occurrence of each video remains, even when the input uses both the asset and job IDs. Both routes preserve byte sizes and derive file extensions from the stored MIME. ZIP stream bytes and query counts have separate tests.

```sh
~/.local/bin/fumiao-test node --import tsx --test --test-concurrency=1 \
  --test-name-pattern='archive tickets preserve requested order' tests/advanced/canvases.test.ts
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
