# Historical Studio regressions

This table covers the 44 issues with the `bug` label and a `completed` close reason in the audit's December 2026 snapshot. The fix column records history reachable from the audit branch. **Pending** means the new browser assertions await execution. **Measured** records an earlier passing run, with scope stated in the row. **Example** records a narrower case or an inspected test. **Unresolved** means the reported behavior still lacks direct evidence. **Retired** means the UI path was removed. **Untraceable** means the audit found no reachable fix for the reported outcome.

| Issue | Fix | Evidence and scope |
| --- | --- | --- |
| #25 | `5df7c94c` | **Measured.** [Canvas API](advanced/canvases.test.ts) saves manual titles and notes with absent or incomplete canvas plugins and rejects conflicting versions. |
| #26 | `5df7c94c`, `c1befa87` | **Pending.** [Canvas history](integration/canvas-dialog-error-browser.ts) retries 503 and 504 in place. A successful read of the empty canvas shows the empty message. The earlier Canvas API example passed. |
| #29 | `6bad8091` | **Pending.** [Studio entry](integration/guest-auth-browser.ts) checks both starters with an empty draft, cancellation, confirmed replacement, and navigation away and back. |
| #32 | `f9f594b1` | **Measured.** [Mobile assets](integration/mobile-asset-composer-browser.ts) checks history and favorites, video and audio, and saved and unsaved uploads. |
| #33 | `f9f594b1` | **Measured.** [Mobile assets](integration/mobile-asset-composer-browser.ts) observes favorite and unfavorite through the first tab's normal polling. |
| #34 | `f9f594b1` | **Measured.** [Mobile assets](integration/mobile-asset-composer-browser.ts) compares ordinary and multi-select preview taps at three phone sizes. |
| #37 | `34366a10`, `ac9a3126` | **Example.** [Studio browser](integration/studio-nest-browser.ts) checks price edits during a delayed save and tab changes. |
| #46 | `5cdea590` | **Retired.** `3efe33db` removed the material-pack editor. [Draft refresh](integration/studio-nest-browser.ts) covers a separate race in the legacy reference path. |
| #47 | `0b9685de` | **Pending.** [Asset and composer browser](integration/asset-preview-name-browser.ts) checks single, multiple, and blank lines after leaving and returning. Earlier contenteditable round-trip tests passed. |
| #51 | `0b9685de` | **Pending.** [Asset and composer browser](integration/asset-preview-name-browser.ts) checks that unmatched `@图片1` stays literal after leaving and returning. Earlier direct tests cover matched and unmatched references. |
| #58 | `34366a10` | **Pending.** [Plugin settings](integration/studio-plugin-grid-browser.ts) checks three installed package files and an uninstalled one. |
| #65 | `34366a10` | **Pending.** [Legacy GPU settings](integration/legacy-gpu-models-browser.ts) checks a successful suggestion and a 503 followed by manual naming and real pairing. |
| #66 | `34366a10` | **Pending.** [Plugin settings](integration/studio-plugin-grid-browser.ts) alternates successful and timed-out probes and checks that feedback reflects the latest result. |
| #67 | `34366a10` | **Pending.** [Plugin settings](integration/studio-plugin-grid-browser.ts) keeps installed cards available through two service-list failures and recovers the service in the open drawer. |
| #71 | `6bad8091` | **Pending.** [Studio entry](integration/guest-auth-browser.ts) restores expanded and collapsed desktop settings after visits to two phone widths. |
| #73 | `6bad8091` | **Pending.** [Studio entry](integration/guest-auth-browser.ts) clicks the public footer link from a scrolled document at phone and desktop widths and checks scroll position zero. |
| #75 | `6bad8091` | **Example.** [Guest entry](integration/guest-auth-browser.ts) covers Back, Forward, and reload across login and registration. |
| #83 | `f9f594b1` | **Pending.** [Asset previews](integration/asset-preview-name-browser.ts) starts real audio and video playback in the library and checks that Escape pauses the same media element. Reference preview playback remains unverified. |
| #84 | `5cdea590` | **Example and retired UI.** [Prompt state](advanced/studio-prompt-state.test.ts) covers pruning deleted legacy packs and rebasing surviving references. The pack editor was removed in `3efe33db`. |
| #85 | `a5800b1c` | **Example, measured.** [Organization settings](integration/team-workspace-entry-browser.ts) shows the duplicate-name error in the member dialog and accepts a corrected retry. |
| #86 | `5cdea590` | **Example and retired UI.** [Prompt state](advanced/studio-prompt-state.test.ts) covers expansion order and token conversion for legacy packs. The pack import UI was removed in `3efe33db`. |
| #87 | `a5800b1c` | **Measured.** [Organization settings](integration/team-workspace-entry-browser.ts) checks trimmed searches, two no-match inputs, and header and empty-state geometry at three widths. |
| #88 | `0b9685de` | **Pending.** [Asset and composer browser](integration/asset-preview-name-browser.ts) checks image and video chips disappear in audio and return with the video draft. Earlier direct tests cover draft switching and restoration. |
| #89 | `a5800b1c` | **Measured.** [Organization settings](integration/team-workspace-entry-browser.ts) checks the admin and member labels across three searches and three widths. |
| #90 | `0b9685de` | **Pending.** [Asset and composer browser](integration/asset-preview-name-browser.ts) checks two valid audio seed bounds and two invalid values. Valid seeds survive switching modes. |
| #91 | `a5800b1c` | **Measured.** [Organization settings](integration/team-workspace-entry-browser.ts) rejects five blank inputs in both forms and accepts a trimmed CJK name. [Identity API](advanced/original-identity.test.ts) adds create and edit examples. |
| #92 | `a5800b1c` | **Measured.** [Organization settings](integration/team-workspace-entry-browser.ts) checks five date offsets, six credit amounts, and one persisted valid invite. |
| #93 | `f9f594b1` | **Pending.** [Asset details](integration/asset-preview-name-browser.ts) keeps the same image open after cancellation by button and Escape. A subsequent Escape closes the image. |
| #94 | `5cdea590` | **Pending.** [Asset and composer browser](integration/asset-preview-name-browser.ts) checks the audio-mode guidance when choosing an image in the library. Earlier direct tests also cover zero-reference models. |
| #95 | `a5800b1c` | **Measured.** [Organization settings](integration/team-workspace-entry-browser.ts) checks all four organization labels at 320, 390, and 1280 pixels. |
| #103 | `b0bbd2ba` | **Pending.** [Canvas browser](integration/canvas-surfaces-browser.ts) checks disabled paste on an empty clipboard, then copies a note and a text node in turn. Empty-selection copy preserves the clipboard and leaves keyboard and menu paste usable. Earlier snapshot tests passed. |
| #104 | `b0bbd2ba` | **Measured, direct.** [Canvas interactions](advanced/canvas-interactions.test.ts) checks consecutive paste offsets across three layouts and three anchor cases. |
| #105 | `b0bbd2ba` | **Measured, direct.** [Canvas interactions](advanced/canvas-interactions.test.ts) checks each subset of four nodes and each context-click target. |
| #106 | `c1befa87` | **Pending.** [Canvas browser](integration/canvas-surfaces-browser.ts) checks the zoom menu and Shift+2 with one image selected and after clearing the selection. Earlier direct tests cover modifier and key-code variations. |
| #107 | `b0bbd2ba` | **Pending.** [Canvas browser](integration/canvas-surfaces-browser.ts) renames the same open canvas twice and verifies text and note download names and contents. Earlier direct tests cover title fallbacks. |
| #108 | `c1befa87` | **Pending for narration text.** [Canvas browser](integration/canvas-surfaces-browser.ts) types two edits in the current document node editor, then undoes and redoes each edit and a prior node addition. The shot-list dialog and its voice-instruction field were removed. |
| #109 | `b0bbd2ba` | **Pending.** [Canvas browser](integration/canvas-surfaces-browser.ts) checks download availability for empty image and video nodes, an empty media selection, and the same selection with a note. The text and note context menus close on download. Earlier direct tests cover 128 mixed selections. |
| #110 | `c1befa87` | **Pending.** [Canvas browser](integration/canvas-surfaces-browser.ts) opens the asset library and upload chooser and pans the camera with the minimap while each image and video generator is open at 390×844 and 360×760. |
| #111 | `c1befa87` | **Pending.** [Canvas browser](integration/canvas-surfaces-browser.ts) checks all six label chips are within the viewport, then clicks the rightmost chip and verifies the saved label on image and video nodes at both phone sizes. |
| #187 | `da61c541` | **Measured.** [Plugin settings](integration/studio-plugin-grid-browser.ts) checks grid alignment, gaps, and footer insets at six widths in two themes. |
| #188 | `4b05a0b8` | **Measured.** [Chat settings](integration/chat-settings-spacing-browser.ts) checks provider form geometry at four widths and empty-submit feedback at desktop width. |
| #189 | `759f53b1`, `e09b1559` | **Example, inspected.** [Studio browser](integration/studio-nest-browser.ts) checks price form geometry, dirty controls at three scroll positions, and simulated keyboard avoidance. |
| #190 | `97b04840` | **Example, measured.** [Plugin settings](integration/studio-plugin-grid-browser.ts) checks the contributed page heading. Merchant and ledger button spacing remain unresolved. |
| #216 | Untraceable | **Unresolved for delivery. Measured for requests.** [Muse request adapter](advanced/sandbox-request.test.ts) forwards 5, 6, 8, and 10 seconds for both supported aspect ratios. The [package upgrade fixture](advanced/installed-packages.test.ts) sends one-second media for five-second jobs and asserts completion. Matching delivered duration requires an upstream fixture or a reachable artifact policy. |

The timeline split property in [Canvas workbench](advanced/canvas-workbench.test.ts) has no matching issue in the snapshot.
