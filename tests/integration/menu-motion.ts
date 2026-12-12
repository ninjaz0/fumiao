import type { Page } from "@playwright/test";

export function observeMenuEntry(page: Page, selector: string) {
  return page.evaluateHandle(selector => {
    const samples: { x: number; y: number; width: number; height: number; opacity: number }[] = [];
    function capture(event: Event) {
      const menu = event.target;
      if (!(menu instanceof HTMLElement) || !menu.matches(selector)) return;
      const animations = menu.getAnimations();
      if (!animations.length) return;
      document.removeEventListener("transitionrun", capture);
      document.removeEventListener("animationstart", capture);
      const times = animations.map(a => a.currentTime);
      for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
        for (const a of animations) a.currentTime = Number(a.effect!.getComputedTiming().endTime) * progress;
        const { x, y, width, height } = menu.getBoundingClientRect();
        samples.push({ x, y, width, height, opacity: Number(getComputedStyle(menu).opacity) });
      }
      animations.forEach((a, i) => { a.currentTime = times[i]; });
    }
    document.addEventListener("transitionrun", capture);
    document.addEventListener("animationstart", capture);
    return samples;
  }, selector);
}
