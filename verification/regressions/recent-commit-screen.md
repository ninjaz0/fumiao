# Recent commit screen

The main interval `ae8dda02..36f97663` contains 17 commits, including seven merges. The local `origin/review-253` tip was `cb723b6203103bce0ad8dcd487b1a4cce079bee7` at inspection. Its six branch-only commits appear below the main interval. These records sit outside the frozen [241-row ledger](commit-behaviors.tsv).

| Commit | User-facing change or reason for exclusion | Evidence and open checks |
| --- | --- | --- |
| `bd6c2ef3` | Align generator references with controls, keep remove actions inside thumbnails, and show a blocking reference hint once. | Browser fixture asserts tile, button, caption, and upload-slot geometry. Exact duplicate-hint behavior remains open. [Generator fixture](../../tests/integration/composer-option-select-keyboard-browser.ts) |
| `1dd06a72` | Restore workspace panel fills, keep dock and mobile assistant clear, and align menus, asset placeholders, and the audio composer. | Browser fixture checks chrome overlap and menu sizing. The broader change includes placeholder icons, fill across tool panels, and document headers without equivalent assertions. [Canvas chrome fixture](../../tests/integration/composer-option-select-keyboard-browser.ts) |
| `a17f38df` | Restore rehearsal tracks, route timing, and director-scoped Agent plans. Applying a plan retains other tracks and timeline keys outside the edited span. | Three selected in-process tests passed for route interpolation and track retention. The Agent authorization fixture and standalone browser application check were inspected. [Track tests](../../tests/advanced/canvas-workbench.test.ts), [Agent API fixture](../../tests/advanced/chats.test.ts), [Director browser fixture](../../tests/integration/studio-3d-director.ts) |
| `17ae1179` | Repository checks for pinned production assets and append-only migrations. No Studio fix. | Fixtures cover pinned edits and migration edit, rename, and ordering violations. [Repository fixtures](../../tests/repository/history-contracts.test.ts) |
| `f9e1f7cf` | Preserve off-filter library selections at the cap, recognize loaded duplicate node IDs in the reference picker, and clean up derivative objects if publication fails or loses a race. | Reference parity, duplicate-ID, capped selection, draft-pruning, and derivative persistence tests passed. Library click-through, canvas responsiveness, and video/clip frame claims remain outside that run. [Reference parity](../../tests/advanced/canvas-reference-options.test.ts), [Legacy IDs](../../tests/advanced/canvas-reference-legacy-duplicates.test.ts), [Library selection](../../tests/advanced/studio-library-selection.test.ts), [Draft pruning](../../tests/advanced/studio-prompt-state.test.ts), [Derivatives](../../tests/advanced/derivative-persistence-properties.test.ts) |
| `ff4be4a0` | Correct contributor-guide references. Documentation only. | English and Chinese guide patches inspected. |
| `38dfa5d1` | Defaults for actor yaw and pose apply to route keys, with explicit per-key pose still overriding the default. | `director plans merge object and camera tracks with the saved scene` passed. Browser fixture inspected. [Plan test](../../tests/advanced/canvas-workbench.test.ts), [Director browser fixture](../../tests/integration/studio-3d-director.ts) |
| `2e227120` | Restore a visible keyboard outline when focus returns to the audio prompt. | Browser fixture presses Tab and Shift+Tab, then checks focus and outline. [Canvas browser fixture](../../tests/integration/canvas-surfaces-browser.ts) |
| `2b4a8dc7` | Integrate #255. | No separate correction in the combined and remerge patches. See `f9e1f7cf`. |
| `0d7ac523` | Compose #255 and the #252 branch. | Combined patch drops imports removed on the parent branches. Remerge has no additional change. |
| `4909135a` | Disambiguate the pose control in a browser fixture. Test-only change. | Uses the combobox role to check the actor pose. |
| `2861dc7f` | Resolve the canvas icon import conflict. | Resolution retains the menu icons from #251 and the unused-import cleanup from #255. No separate user behavior. |
| `49cf8275` | Integrate #252. | No separate correction in the combined and remerge patches. See `a17f38df` and `38dfa5d1`. |
| `412f3667` | Integrate #254. | No separate correction in the combined and remerge patches. |
| `e64da5fb` | Compose #251 with the updated main branch. | No separate correction in the combined and remerge patches. |
| `97b9b27b` | Retry a reset HTTP connection once while the collaboration fixture polls a save. Test-only change. | Fixture enables the request client's one-retry option. |
| `36f97663` | Integrate #251. | No separate correction in the combined and remerge patches. See `bd6c2ef3`, `1dd06a72`, and `2e227120`. |

## Local #253

| Commit | User-facing change or reason for exclusion | Evidence and open checks |
| --- | --- | --- |
| `8f1d5382` | Introduce the Studio CLI, private edit/export paths, and workspace-selected job, asset, and media reads. Existing private media delivery revalidates workspace membership before streaming. | CLI download, job scope, private image edit and frame tests were inspected at the branch tip. Revocation during delivery requires its own assertion. |
| `6d3d1a13` | Release the image or timeline render slot before a client finishes receiving output. | Both renderers release before delivery and guard final cleanup. The existing paused clip-output fixture drives a different path. An overlapping image or timeline delivery case remains open. |
| `f02ee918` | Expose browser-assisted media workflows through the CLI and share renderer sources. | Timeline, fusion, still, film, and cutout fixtures inspected. No separate existing-product fix isolated in the renderer moves. |
| `e6a8d3b8` | Repair Turbopack imports for shared renderer sources. | Import specifiers and TypeScript configuration inspected. Build verification remains open. |
| `bc590d7b` | Check decoded film output with isolated browser execution. Test-only change. | Film fixture compares frames around a private reshoot and verifies audio. |
| `cb723b62` | Document CLI installation and usage. Documentation only. | English and Chinese README patches inspected. |

The focused run passed 48 Node tests, including the five new frozen-ledger tests and 33 derivative permutations. The tests used synthetic data and in-process adapters. All browser, database, repository-process, and build fixtures in this screen were inspected without execution.

```sh
git log --reverse --oneline ae8dda02..36f97663
git log --reverse --oneline 36f97663..cb723b62
```

## Merged CLI and interaction changes through 00b2f677

The next interval `36f97663..00b2f677` contains 30 commits (seven merges).
It includes the six CLI commits above. The other 24 are grouped here by behavior.
This supplement does not increase the frozen ledger's denominator or promote a
multi-fix commit to complete coverage.

| Revisions | Behavior and executable checks | Boundaries |
| --- | --- | --- |
| 755635d2, 0e98a4ff, 1217a0ff, 57e48e23, 7ff2f628, 20c6996a, 05f39a5e, e701bf50 | CLI installation, shared camera and panorama, browser compatibility, timeline export, SDK imports and combined release checks. See [installation](../../tests/repository/installed-cli.test.ts), [CLI](../../tests/advanced/studio-cli.test.ts) and [director capture](../../tests/integration/director-photo-api.ts). | Local execution does not exercise all installer platforms or every FFmpeg version. The overlapping output case for 6d3d1a13 remains separate. |
| ee58ca68, 0aa2bf47, b0a44933, f39fdbcc, 36bd7639, e4c1e226, 9d2b7317, a03005a4, db79ed62, 0de1d6ce, 28c79bd0 | [Film API cases](../../tests/integration/creative-film-api.ts) cover truncated video, variable frame timing, fractional cuts, color, AAC priming and final packets, and 120 frames of a five-second local storyboard. | Muse delivery is covered separately by [the provider fixture](../../tests/integration/studio-muse-runtime.ts). These finite encodings cannot establish correctness for arbitrary input containers. |
| e4cc0a12, 9cbb717b, fe8d2dca, ef026eaf, 00b2f677 | Reversible interactions, drafts, selection edits and leaving while writes are pending. See [motion](../../tests/integration/chat-motion-browser.ts), [navigation](../../tests/helpers/studio-favorite-navigation.ts) and [failure schedules](../invariants/favorites.md). The integrated e8fe30f9 passed 14 hook cases and 208 finite selection histories under the batch-failure contract. | The synchronous selection proof alone excludes pending network writes. The finite histories do not prove every asynchronous schedule or every animation. |

Reproduce the delta with `git log --reverse --oneline 36f97663..00b2f677 --not cb723b62`.
