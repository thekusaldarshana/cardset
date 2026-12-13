import { CAROUSEL_CSS, LIVE_JS } from './carousel.js';
import { esc } from './templates.js';
import type { BrandMode, OutputFileEntry, PackKind, ProjectLink, VideoEntry } from './types.js';
import { formatBytes } from './utils.js';

export const CARDSET_REPO = 'https://github.com/thekusaldarshana/cardset';
export const CARDSET_PRODUCT = 'https://opendx.kusaldarshana.com/products/cardset';

// The mark: three stacked cards, drawn with currentColor so it follows the page's brand colours.
export const LOGO_SVG =
  '<svg viewBox="0 0 32 32" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="4" width="16" height="20" rx="3" opacity=".35"/><rect x="6" y="7" width="16" height="20" rx="3" opacity=".65"/><rect x="3" y="10" width="16" height="20" rx="3" fill="currentColor" fill-opacity=".15"/></svg>';

// Tab icon: the same mark, drawn in the creation's accent colour, as a data: URI (the CSP allows img data:).
export const faviconHref = (accent: string): string =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="${accent}" stroke-width="2.4" stroke-linejoin="round"><rect x="9" y="4" width="16" height="20" rx="3" opacity=".45"/><rect x="6" y="7" width="16" height="20" rx="3" opacity=".75"/><rect x="3" y="10" width="16" height="20" rx="3" fill="${accent}" fill-opacity=".25"/></svg>`,
  );

export const SITE_HEADER = `<nav class="top"><a class="brand" href="${CARDSET_PRODUCT}" rel="noopener">${LOGO_SVG}<span>cardset</span></a><span class="navlinks"><a href="${CARDSET_REPO}" rel="noopener">GitHub</a><a href="${CARDSET_PRODUCT}" rel="noopener">Product</a></span></nav>`;

export const SITE_FOOTER = (date: string): string =>
  `<footer class="foot"><span>Made with <a href="${CARDSET_PRODUCT}" rel="noopener">cardset</a>${date ? ` · ${esc(date)}` : ''}</span><span class="navlinks"><a href="${CARDSET_REPO}" rel="noopener">GitHub</a><a href="${CARDSET_PRODUCT}" rel="noopener">About cardset</a></span></footer>`;

export interface PageBrandPalette {
  readonly mode: BrandMode;
  readonly bg: string;
  readonly fg: string;
  readonly muted: string;
  readonly line: string;
  readonly accent: string;
  readonly onAccent: string;
}

// One stylesheet for the local page and the hosted one (the hosted page copies this verbatim; keep them identical).
export const PAGE_CSS = (b: PageBrandPalette, family: string | null | undefined): string =>
  `:root{color-scheme:${b.mode};--bg:${b.bg};--fg:${b.fg};--muted:${b.muted};--line:${b.line};--accent:${b.accent};--on:${b.onAccent}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 ${family ? `"${esc(family)}",` : ''}system-ui,sans-serif}
a{color:var(--accent)}main{max-width:980px;margin:0 auto;padding:12px 22px 40px}
nav.top,.foot{max-width:980px;margin:0 auto;padding:16px 22px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.brand{display:inline-flex;align-items:center;gap:9px;color:var(--fg);text-decoration:none;font-weight:700;letter-spacing:-.01em}.brand svg{color:var(--accent)}
.navlinks{display:flex;gap:18px;flex-wrap:wrap}.navlinks a{color:var(--muted);text-decoration:none;font-size:14px}.navlinks a:hover{color:var(--accent)}
nav.top,.foot{max-width:none;padding-inline:max(22px,calc((100% - 936px)/2))}nav.top{border-bottom:1px solid var(--line)}
.hero{text-align:center;margin:36px 0 8px}.kicker{margin:0 0 10px;font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:var(--accent);font-weight:700}
h1{font-size:clamp(30px,5.5vw,52px);line-height:1.08;letter-spacing:-.025em;margin:0 0 10px;overflow-wrap:anywhere}
.sub{color:var(--muted);max-width:640px;margin:0 auto 22px}.actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:center}
.btn{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--line);background:transparent;color:var(--fg);padding:11px 18px;border-radius:12px;font:600 15px/1 inherit;text-decoration:none;cursor:pointer}
.btn:hover{border-color:var(--accent)}.btn.pri{background:var(--accent);color:var(--on);border-color:var(--accent)}
.tlinks{display:flex;flex-wrap:wrap;gap:6px 20px;justify-content:center}.tlinks a{color:var(--accent)}
.local{display:none}.is-file .local{display:inline-flex}.hosted-only{display:none}
section{margin-top:44px}h2{font-size:15px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:0 0 14px}
img.og{width:100%;max-width:600px;height:auto;aspect-ratio:1200/630;border-radius:14px;border:1px solid var(--line);display:block}
.vids{display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start}.vid{margin:0}
.vid video{display:block;height:360px;border-radius:14px;border:1px solid var(--line);background:#000;max-width:100%;object-fit:contain}
.vid video.v916{aspect-ratio:9/16}.vid video.v169{aspect-ratio:16/9}
.vid figcaption{color:var(--muted);font-size:14px;margin-top:6px}
@media (max-width:760px){.vid{width:100%}.vid video{height:auto;width:100%}}
pre{background:color-mix(in srgb,var(--fg) 7%,transparent);border-radius:12px;padding:14px;overflow:auto;font-size:13px;margin:12px 0 0}
table{border-collapse:collapse;width:100%;max-width:560px}td{padding:7px 0;border-bottom:1px solid var(--line)}td:last-child{text-align:right;color:var(--muted)}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0}.row code{flex:1;min-width:200px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;overflow:auto;white-space:nowrap;font-size:13px}
.hint{color:var(--muted);font-size:14px}.foot{border-top:1px solid var(--line);margin-top:56px;color:var(--muted);font-size:14px}.foot a{color:var(--muted)}.foot a:hover{color:var(--accent)}`;

export interface PageCardInput {
  readonly file: string;
  readonly id: string;
  readonly label?: string | undefined;
}

export interface PageCloudInput {
  readonly url: string;
  readonly ogImage: string;
}

export interface PageMetaInput {
  readonly kind?: PackKind | undefined;
  readonly brand: PageBrandPalette;
  readonly font: { readonly family: string };
  readonly generatedAt: string;
}

export interface BuildPageParams {
  readonly meta: PageMetaInput;
  readonly name: string;
  readonly title: string;
  readonly desc: string;
  readonly cards: readonly PageCardInput[];
  readonly og?: string | null | undefined;
  readonly videos?: readonly VideoEntry[] | undefined;
  readonly files?: readonly OutputFileEntry[] | undefined;
  readonly dest: string;
  readonly ogUrl?: string | null | undefined;
  readonly base?: string | null | undefined;
  readonly cloud?: PageCloudInput | null | undefined;
  readonly snippet?: string | null | undefined;
  readonly links?: readonly ProjectLink[] | undefined;
}

// index.html: everything in one self-contained page. Opened from disk it shows the cards as the signature coverflow, the link-preview
// image, the videos, the file list with an open-folder button, and (if uploaded) the share links. Hosted, it is also the share page:
// the Open Graph tags make posting its URL show og.png. Every dynamic string is escaped; the CSP allows only our own inline script/style.
export function buildPage({
  meta,
  name,
  title,
  desc,
  cards,
  og,
  videos = [],
  files = [],
  dest,
  ogUrl,
  base,
  cloud,
  snippet,
  links = [],
}: BuildPageParams): string {
  const b = meta.brand;
  const label = (c: PageCardInput): string => esc(c.label || c.id);
  const fileRows = files
    .map(f => `<tr><td><a href="${esc(f.name)}" download>${esc(f.name)}</a></td><td>${esc(formatBytes(f.bytes))}</td></tr>`)
    .join('');
  const vids = videos
    .map(
      v =>
        `<figure class="vid"><video class="${v.tall ? 'v916' : 'v169'}" src="${esc(v.file)}" controls playsinline muted loop preload="metadata"${v.poster ? ` poster="${esc(v.poster)}"` : ''}></video><figcaption>${esc(v.label)}</figcaption></figure>`,
    )
    .join('');
  const canon = base ? `${base}index.html` : null;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${esc(title).slice(0, 120)}</title>
<link rel="icon" type="image/svg+xml" href="${faviconHref(b.accent)}">
<meta name="description" content="${esc(desc).slice(0, 200)}">
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title).slice(0, 120)}"><meta property="og:description" content="${esc(desc).slice(0, 200)}">
${ogUrl ? `<meta property="og:image" content="${esc(ogUrl)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">` : ''}
${canon ? `<meta property="og:url" content="${esc(canon)}"><link rel="canonical" href="${esc(canon)}">` : ''}
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title).slice(0, 70)}"><meta name="twitter:description" content="${esc(desc).slice(0, 200)}">${ogUrl ? `<meta name="twitter:image" content="${esc(ogUrl)}">` : ''}
<style>
${PAGE_CSS(b, meta.font.family)}${CAROUSEL_CSS}
</style></head><body>
${SITE_HEADER}
<main>
<header class="hero"><p class="kicker">${meta.kind === 'site' ? 'Website' : 'Repository'}</p><h1>${esc(name)}</h1><p class="sub">${esc(desc).slice(0, 220)}</p>
<div class="actions"><a class="btn pri" href="${esc(dest)}" rel="noopener">Open ${esc(name)} →</a>
${links.filter(l => l.url !== dest).map(l => `<a class="btn" href="${esc(l.url)}" rel="noopener">${esc(l.label)} ↗</a>`).join('')}
<a class="btn local" href="./" title="Show this folder in your browser's file view">Open folder</a><button class="btn local" type="button" data-copy-path>Copy folder path</button></div></header>

<section><h2>Cards</h2><div class="cc" data-cc><div class="cc-stage" tabindex="0"><div class="cc-track">
${cards.map((c, i) => `<figure class="cc-card" data-label="${label(c)}"><img src="${esc(c.file)}" alt="${label(c)} card" width="720" height="900"${i > 2 ? ' loading="lazy"' : ''} draggable="false"></figure>`).join('\n')}
</div></div><div class="cc-controls"><button class="cc-btn" data-prev type="button" aria-label="Previous card">←</button><div class="cc-dots">${cards.map((_, i) => `<button class="cc-dot" type="button" aria-label="Card ${i + 1}"></button>`).join('')}</div><button class="cc-btn" data-next type="button" aria-label="Next card">→</button></div>
<div class="cc-label"></div></div></section>

${og ? `<section><h2>Link preview</h2><img class="og" src="${esc(og)}" alt="Link preview image" width="1200" height="630"><p class="hint">This is the image shown when a link to your page is pasted into a chat or a post.</p>
${snippet ? `<pre>${esc(snippet)}</pre>` : ''}</section>` : ''}
${vids ? `<section><h2>Videos</h2><div class="vids">${vids}</div></section>` : ''}
<section><h2>Share online</h2>${cloud ? `<p class="hint">Public to anyone with the link. Delete any time with <code>cardset delete</code>.</p>
<div class="row"><code>${esc(cloud.url)}</code><button class="btn" type="button" data-copy="${esc(cloud.url)}">Copy page link</button></div>
<div class="row"><code>${esc(cloud.ogImage)}</code><button class="btn" type="button" data-copy="${esc(cloud.ogImage)}">Copy image link</button></div>` : `<p class="hint">Not uploaded. Run cardset again with cloud sharing on to get a link and an image URL you can use anywhere.</p>`}</section>
<section><h2>Files</h2><table>${fileRows}</table></section>
</main>${SITE_FOOTER(meta.generatedAt.slice(0, 10))}
<script>
if (location.protocol === 'file:') document.documentElement.classList.add('is-file');
document.querySelectorAll('[data-copy]').forEach(function (b) { b.addEventListener('click', function () { navigator.clipboard.writeText(b.getAttribute('data-copy')); b.textContent = 'Copied'; }); });
var cp = document.querySelector('[data-copy-path]'); if (cp) cp.addEventListener('click', function () { var p = decodeURIComponent(location.pathname).replace(/^\\/([A-Za-z]:)/, '$1').replace(/[^\\/\\\\]*$/, ''); navigator.clipboard.writeText(p); cp.textContent = 'Copied'; });
${LIVE_JS}
</script></body></html>`;
}
