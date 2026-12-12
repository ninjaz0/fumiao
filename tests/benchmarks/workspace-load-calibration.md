# Signed-in Studio readiness calibration

The direct `ae8dda02` / `34069209` comparison recorded a 341.6 ms baseline median and a 51.2 ms candidate median across nine warm navigations per build. The 100× target is 3.416 ms. Every candidate navigation exceeded that target before the first document byte arrived (4.3–7.2 ms).

Candidate round 3 produced the 51.2 ms median. On that navigation Chromium received the first document byte at 5.6 ms, fetched state at 7.3–27.3 ms, finished the last card image response at 38.6 ms, and fetched the quote at 33.7–40.1 ms. Playwright first observed the saved editable draft at 42.8 ms. It then filled the editor and observed final readiness at 51.2 ms. Image and quote requests overlap. The final predicate checks the image URLs, completion and dimensions, the displayed quote, the enabled submit button and the focused edit.

Across the nine candidate runs, the interval between the two successful predicates was 8.3–11.8 ms (median 8.6 ms). The original report has no timestamps for the first false polls, input delivery, or the instant each predicate first became true. On round 3 the actual edit and subsequent observation fit within 8.4 ms. The data cannot divide that interval among them.

The raw observations are in `direct-ae8dda02-34069209-20261211T044757Z-90607/browser.json`, SHA-256 `a6945cf9f5861c27a9f08bb184e80dd5b7582bc96c0244ff104e8c05af7332c2`.

## Run the controls

Run this command in a dependency-installed checkout with the pinned Chromium available. The direct run used Node v24.22.3, Playwright 1.65.1 and Chromium 159.0.8154.6.

```sh
~/.local/bin/fumiao-test node --import tsx tests/benchmarks/workspace-load-calibration.ts
```

The script prints JSON for nine rounds per control, after one warmup per control. Each round reverses the order. Each sample starts after the synthetic DOM and eight inline images are ready. It uses the frozen editor and readiness conditions, the same viewport, and a real `locator.fill` in an offline browser context.

- **Immediate.** The saved draft, images, quote and submit button are ready before the first wait. The real edit completes the final condition. Both waits must succeed on their first predicate evaluation.
- **Delayed.** The submit button stays disabled until an 80 ms timer fires after trusted input. Every final observation must follow the recorded enable time, and the final wait must retry in at least one measured round.

Playwright 1.65.1's `playwright-core/lib/coreBundle.js` calls `next()` as soon as it installs `waitForFunctionExpression`. Only a false predicate schedules the default `requestAnimationFrame(next)` retry. For a contenteditable, `_fill` checks visible, enabled, editable and non-inert state. The injected fill focuses and selects its contents, then Chromium receives `Input.insertText`.

All event times use the document's `performance.now()` clock. `armed` marks the prepared fixture. `editableToBeforeInputMs` includes returning the wait result, resolving the locator, actionability checks, focus, selection and dispatch. `beforeInputToInputMs` brackets the browser's text change with trusted events. `inputToPrerequisiteMs` is zero in the immediate control and measures the actual timer delay in the delayed control. `prerequisiteToObservedMs` starts at the input listener or just after the button becomes enabled. It ends at the successful final predicate. Both starting marks follow the corresponding mutation, so this interval is a lower bound on the time between the condition becoming true and its observation, subject to clock precision.

Compare the range and median of `editableToReadyMs` with Studio's observed 8.3–11.8 ms. Similar intervals would show that a prepared page can incur a tail of that size. The synthetic control omits navigation, Studio handlers, layout complexity and network work. Its timings cannot be subtracted from Studio's 51.2 ms to estimate a product gain.
