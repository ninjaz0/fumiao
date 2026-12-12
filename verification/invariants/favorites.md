# Favorites selection and navigation

Run the replay from the audit checkout root. It exits nonzero when a counterexample violates an assertion.

```sh
~/.local/bin/fumiao-test node verification/invariants/favorites-replay.mjs ef026eafa02f8e5b761ad76251fb661690c918cf --batch-failure
~/.local/bin/fumiao-test node verification/invariants/favorites-replay.mjs fe8d2dca0c6b097b7beebe7a3e33fb9ee32b6f25
~/.local/bin/fumiao-test node verification/invariants/favorites-replay.mjs e4cc0a12e0ac0e3fe183165e586713a8cbb2a84e
~/.local/bin/fumiao-test node verification/invariants/favorites-replay.mjs ef026eafa02f8e5b761ad76251fb661690c918cf
```

The replay uses Node.js 22 or later and the existing TypeScript package. If the audit checkout has no `node_modules`, add `env FUMIAO_TYPESCRIPT=/absolute/path/to/node_modules/typescript` between `fumiao-test` and `node`. The default revision is `fe8d2dca`.

## Model and replay scope

- The selection model enumerates 208 histories with three or 201 synthetic assets. It checks one removal of selected A, zero to two later selection edits, an optional state update that hides selected B, and either a successful removal or a 503. Pending A consumes one of 200 slots while outside the actionable set. A 503 restores A alongside the selection at the time of the reply. A successful removal releases A's slot.
- The navigation model tracks outstanding writes in click order and records a failed write against its asset. A successful newer write can resolve the failure for the same asset. The tested leave request comes after the clicks and before the replies. The model permits canvas navigation when the outstanding writes finish and the failed undo has been resolved.
- With `--batch-failure`, any failed write in the pending batch keeps Studio open on the first attempt to leave. The extra checks read the error notice and require a second, explicit click to open canvas. Two additional histories initiate navigation after the failed response while a later write is pending. One of them also retries A successfully and checks that retrying alone keeps Studio open.
- The replay reads source from Git at the requested revision. It executes `useLibrary`, the Studio favorite overlay and write queue, the batch and undo handlers, the single-asset favorite handler, `navigate("canvas")`, and the request helper. The replay compares five selection schedules and six navigation schedules with the model. It reads actionable keys and visible assets, captures the requested PUTs and navigation, and checks the simulated server favorites after each reply.
- The replay uses a synchronous hook driver with queued state updates and post-render effects. It supplies a synthetic workspace, controlled `fetch` responses, a test `location.assign`, and an inert error refresh. The scope is a single Favorites selection session, one active workspace, a desktop canvas action, and up to three serial writes. React scheduling, actual server persistence, browser unload, retries, workspace switches, and failures outside these schedules remain outside the replay.
- The [synchronous SMT model](../../tests/proofs/asset-selection.smt2) and its 47 TypeScript comparisons cover a single select-all toggle. The asynchronous model checks only the finite histories above.

## Recorded results

| Revision | Checks | Observed behavior |
| --- | --- | --- |
| `e4cc0a12e0ac0e3fe183165e586713a8cbb2a84e` | 2 pass, 10 fail | A loses its selection after a 503 if the user selects B or selects all. The pending A slot can be taken by the last card. Canvas opens before the first reply in the undo cases, so the queue skips the undo PUT. |
| `fe8d2dca0c6b097b7beebe7a3e33fb9ee32b6f25` | 11 pass, 1 fail | All five selection schedules pass. Undo reaches the server before canvas in the two-write success case. In the three-write failure case, canvas opens after B succeeds while A stays unfavorited. |

The three-write counterexample queues remove A, undo A, and remove B before opening canvas. The replies are 200, 503, and 200. The replay observes all three PUTs and `location.assign("/canvas?workspace=1")`, with neither asset in the server favorites. The model keeps canvas closed. With three 200 replies, the replay observes A favorited, B removed, and canvas open.

## Existing Chromium observations

The recorded selection and navigation traces are under `/Volumes/Oliver/Docker/fumiao-tests/tmp/fumiao.C4aHNX/`. These observations come from the earlier Chromium runs.

| Trace | `e4cc0a12` | `fe8d2dca` |
| --- | --- | --- |
| `*-review-selection-trace.log` | A is unselected after the 503 in both histories. Select-all reaches 200 while A is pending and selects the last card. | A and B are selected after the first 503. With select-all, 199 are actionable while A is pending, the last card stays unselected, and 200 are selected after the 503. |
| `*-review-nav-trace.log` | The server receives `favorite: false` only. Returning to Favorites and reloading shows zero cards. | The server receives `favorite: false` followed by `favorite: true`. Returning and reloading shows A. |

The Chromium traces cover the two original regressions. The three-write counterexample above comes from the hook replay.

## Departure after a failed write

The UX owner and independent reviewer confirmed the batch-failure rule for #256. Studio finishes accepted writes and shows the failed operation on the first attempt to leave. The displayed star follows the server. The member can leave on a second click. This includes an unsuccessful removal followed by a successful undo of the same asset.

On `ef026eaf` the model that permits departure after a newer success on the same asset passed 11 of 12 checks. Its one counterexample starts with A in favorites. A's removal returns 503 and its queued undo returns 200. Both requests arrive, A is still a favorite, and Studio stays open with the first error. The model expected canvas to open. The three-write history that failed on `fe8d2dca` now passes.

The batch-failure rule passed 14 of 14 checks at `ef026eaf` and 10 of 14 at `fe8d2dca`. For the newer revision, a failed A undo followed by a successful B write keeps Studio open both when the user clicks before the failure and when they click after it while B is pending. The replay checks the keys saved on the synthetic server and the visible error. A second explicit departure succeeds. These two rules deliberately retain separate runnable expectations for a failed removal followed by a successful undo of the same asset.

The UX owner also exercised these paths in Chromium on the fixed `ef026eaf` instance. For a failed removal and successful undo of A, the first departure stayed on `/studio`, showed the removal error, sent zero canvas requests and left A favorited. A second click opened `/canvas` with one canvas request. The only favorite writes across both attempts were `[false, true]`. When A's undo failed and B's removal succeeded, both departure timings produced zero initial canvas requests and server favorites `[false, false]`. The recorded logs are `ef026eaf-fixed-same-key.log` and `ef026eaf-fixed-favorite-navigation.log` in the UX evidence directory above.
