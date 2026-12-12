import type { Page } from "@playwright/test";

export function observeMenuEntry(page: Page, selector: string, eventType: "transitionrun" | "animationstart") {
  return page.evaluateHandle(({ selector, eventType }) => {
    const samples: { x: number; y: number; width: number; height: number; opacity: number }[] = [];
    const controller = new AbortController();
    document.addEventListener(eventType, event => {
      const menu = event.target;
      if (!(menu instanceof HTMLElement) || !menu.matches(selector)) return;
      const animations = menu.getAnimations();
      if (!animations.length) return;
      controller.abort();
      const times = animations.map(a => a.currentTime);
      for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
        for (const a of animations) a.currentTime = Number(a.effect!.getComputedTiming().endTime) * progress;
        const { x, y, width, height } = menu.getBoundingClientRect();
        samples.push({ x, y, width, height, opacity: Number(getComputedStyle(menu).opacity) });
      }
      animations.forEach((a, i) => { a.currentTime = times[i]; });
    }, { signal: controller.signal });
    return samples;
  }, { selector, eventType });
}
