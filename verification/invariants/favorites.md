# Favorites selection and navigation

Run the replay from the audit checkout root. Pass the Git revision to test. The two commands below reproduce the recorded results. The replay exits nonzero when a counterexample violates an assertion.

```sh
~/.local/bin/fumiao-test node verification/invariants/favorites-replay.mjs fe8d2dca0c6b097b7beebe7a3e33fb9ee32b6f25
~/.local/bin/fumiao-test node verification/invariants/favorites-replay.mjs e4cc0a12e0ac0e3fe183165e586713a8cbb2a84e
```

The replay uses Node.js 22 or later and the existing TypeScript package. If the audit checkout has no `node_modules`, add `env FUMIAO_TYPESCRIPT=/absolute/path/to/node_modules/typescript` between `fumiao-test` and `node`. The default revision is `fe8d2dca`.

## Model and replay scope

- The selection model enumerates 208 histories with three or 201 synthetic assets. It checks one removal of selected A, zero to two later selection edits, an optional state update that hides selected B, and either a successful removal or a 503. Pending A consumes one of 200 slots while outside the actionable set. A 503 restores A alongside the selection at the time of the reply. A successful removal releases A's slot.
- The navigation model tracks outstanding writes in click order and records a failed write against its asset. A successful newer write can resolve the failure for the same asset. The tested leave request comes after the clicks and before the replies. The model permits canvas navigation when the outstanding writes finish and the failed undo has been resolved.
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
