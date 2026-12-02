export const statusPageCsp =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'";

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const darkPalette = "--bg:#111111;--surface:#1e1e1e;--text:#f4f5f7;--secondary:#a1a8b3;--line:rgba(255,255,255,0.09);--blue:#68a8db;--blue-hover:#7bb5e3;--accent-soft:rgba(104,168,219,0.15);--btn-fg:#0b141c;--shadow:0 8px 24px rgba(0,0,0,0.36)";
const style = `:root{--bg:#f8f9fa;--surface:#ffffff;--text:#09090b;--secondary:#52525b;--line:#e4e4e7;--blue:#3686ad;--blue-hover:#2d7396;--accent-soft:rgba(54,134,173,0.12);--btn-fg:#ffffff;--shadow:0 1px 3px rgba(9,9,11,0.06)}
@media (prefers-color-scheme: dark){:root{${darkPalette}}}
[data-theme="dark"]{${darkPalette}}
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif}
.card{width:100%;max-width:420px;padding:28px 26px;border-radius:12px;border:1px solid var(--line);background:var(--surface);box-shadow:var(--shadow);display:flex;flex-direction:column;gap:14px}
.head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.brand{display:inline-flex;align-items:center;gap:9px;font-size:14px;font-weight:600}
.badge{padding:2px 9px;border-radius:999px;background:var(--accent-soft);color:var(--blue);font-size:12px;font-weight:600;font-variant-numeric:tabular-nums}
h1{margin:2px 0 0;font-size:18px;font-weight:600;line-height:1.4}
p{margin:0;font-size:13.5px;line-height:1.6;color:var(--secondary);overflow-wrap:anywhere}
.actions{margin-top:6px;display:flex;align-items:center}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:36px;padding:0 16px;border-radius:8px;background:var(--blue);color:var(--btn-fg);font-size:13.5px;font-weight:600;text-decoration:none}
.btn:hover{background:var(--blue-hover)}
.btn:focus-visible{outline:2px solid var(--blue);outline-offset:2px}`;

type StatusPage = {
  status: number;
  title: string;
  heading: string;
  message: string;
  action: { label: string; href: string };
  retryAfterSeconds?: number;
};

/** Self-contained because the API and static resources can be unavailable. */
export function renderStatusPage(page: StatusPage) {
  const refresh = page.retryAfterSeconds === undefined
    ? ""
    : `<meta http-equiv="refresh" content="${page.retryAfterSeconds}">`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${refresh}<title>${escapeHtml(page.title)}</title><style>${style}</style></head><body>
<main class="card"><div class="head"><span class="brand">
<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" fill="none" viewBox="0 0 48 48" aria-hidden="true"><path fill="#a9eee4" d="M7 33 18 7h8L15 33z"/><path fill="#6db6fb" d="m18 39 12-29h8L26 39z"/><path fill="#b7a9fc" d="m31 36 6-15h7l-6 15z"/></svg><span>弗淼 AIGC</span></span><span class="badge">${page.status}</span></div>
<h1>${escapeHtml(page.heading)}</h1><p>${escapeHtml(page.message)}</p>
<div class="actions"><a class="btn" href="${escapeHtml(page.action.href)}">${escapeHtml(page.action.label)}</a></div>
</main></body></html>`;
}
