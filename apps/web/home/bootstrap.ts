/** Self-contained pre-paint initialization, serialized with a per-response CSP nonce. */
export function initializeHomepage({
  homepage = true,
  syncThemeColor = false,
} = {}) {
  const storageKey = "fumiao-appearance";
  const themeColor = syncThemeColor ? document.createElement("meta") : null;
  // The pinned stylesheets only read data-theme, so an appearance the user has
  // not chosen yet is resolved from the system setting here.
  const system = window.matchMedia?.("(prefers-color-scheme: dark)");
  const apply = (value: string | null) => {
    const dark = value === "dark" || (value !== "light" && !!system?.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    if (themeColor) themeColor.content = dark ? "#171918" : "#f8f9fa";
  };
  const read = () => {
    try {
      return localStorage.getItem(storageKey);
    } catch {
      return null;
    }
  };
  apply(read());
  // React matches head metadata by its content during hydration.
  if (themeColor) {
    themeColor.name = "theme-color";
    document.head.append(themeColor);
  }
  window.setFumiaoTheme = (value) => {
    apply(value);
    try {
      localStorage.setItem(storageKey, value);
    } catch {}
    window.dispatchEvent(new Event("fumiao-theme"));
  };
  window.addEventListener("storage", (e) => {
    if (e.key === storageKey || e.key === null) apply(e.newValue);
  });
  // Until the user picks one, the page follows the system as it changes.
  system?.addEventListener?.("change", () => {
    const saved = read();
    if (saved === "dark" || saved === "light") return;
    apply(saved);
    window.dispatchEvent(new Event("fumiao-theme"));
  });
  if (!homepage) return;
  const forward = () => {
    const hash = location.hash;
    if (
      hash === "#login" ||
      hash === "#register" ||
      new URLSearchParams(hash.slice(1)).has("invite")
    )
      location.replace("/studio" + location.search + hash);
  };
  forward();
  window.addEventListener("hashchange", forward);
}

declare global {
  interface Window {
    setFumiaoTheme?: (value: "light" | "dark") => void;
  }
}
