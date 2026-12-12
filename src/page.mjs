import { esc } from './templates.mjs';
import { CAROUSEL_CSS, LIVE_JS } from './carousel.mjs';

const kb = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

// index.html: everything in one self-contained page. Opened from disk it shows the cards as the signature coverflow, the link-preview
// image, the videos, the file list with an open-folder button, and (if uploaded) the share links. Hosted, it is also the share page:
// the Open Graph tags make posting its URL show og.png. Every dynamic string is escaped; the CSP allows only our own inline script/style.
export function buildPage({ meta, name, title, desc, cards, og, videos = [], files = [], dest, ogUrl, base, cloud, snippet }) {
  const b = meta.brand;
  const label = c => esc(c.label || c.id);
  const fileRows = files.map(f => `<tr><td><a href="${esc(f.name)}" download>${esc(f.name)}</a></td><td>${esc(kb(f.bytes))}</td></tr>`).join('');
  const vids = videos.map(v => `<figure class="vid"><video${v.tall ? ' class="v916"' : ''} src="${esc(v.file)}" controls playsinline muted loop preload="metadata"${v.poster ? ` poster="${esc(v.poster)}"` : ''}></video><figcaption>${esc(v.label)}</figcaption></figure>`).join('');
  const canon = base ? `${base}index.html` : null;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${esc(title).slice(0, 120)}</title>
<meta name="description" content="${esc(desc).slice(0, 200)}">
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title).slice(0, 120)}"><meta property="og:description" content="${esc(desc).slice(0, 200)}">
${ogUrl ? `<meta property="og:image" content="${esc(ogUrl)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">` : ''}
${canon ? `<meta property="og:url" content="${esc(canon)}"><link rel="canonical" href="${esc(canon)}">` : ''}
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title).slice(0, 70)}"><meta name="twitter:description" content="${esc(desc).slice(0, 200)}">${ogUrl ? `<meta name="twitter:image" content="${esc(ogUrl)}">` : ''}
<style>
:root{color-scheme:${b.mode};--bg:${b.bg};--fg:${b.fg};--muted:${b.muted};--line:${b.line};--accent:${b.accent};--on:${b.onAccent}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 ${meta.font.family ? `"${esc(meta.font.family)}",` : ''}system-ui,sans-serif}
main{max-width:980px;margin:0 auto;padding:40px 22px 64px}
header{text-align:center;margin-bottom:8px}h1{font-size:clamp(30px,5.5vw,52px);line-height:1.08;letter-spacing:-.025em;margin:0 0 10px}
.sub{color:var(--muted);max-width:640px;margin:0 auto 22px}.actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:center}
.btn{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--line);background:transparent;color:var(--fg);padding:11px 18px;border-radius:12px;font:600 15px/1 inherit;text-decoration:none;cursor:pointer}
.btn:hover{border-color:var(--accent)}.btn.pri{background:var(--accent);color:var(--on);border-color:var(--accent)}
.local{display:none}.is-file .local{display:inline-flex}.is-file .hosted{display:none}
section{margin-top:44px}h2{font-size:15px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:0 0 14px}
img.og{width:100%;max-width:600px;border-radius:14px;border:1px solid var(--line);display:block}
.vids{display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start}.vid{margin:0}.vid video{border-radius:14px;border:1px solid var(--line);background:#000;max-width:100%}
.vid figcaption{color:var(--muted);font-size:14px;margin-top:6px}video.v916{height:440px}
pre{background:color-mix(in srgb,var(--fg) 7%,transparent);border-radius:12px;padding:14px;overflow:auto;font-size:13px;margin:12px 0 0}
table{border-collapse:collapse;width:100%;max-width:560px}td{padding:7px 0;border-bottom:1px solid var(--line)}td:last-child{text-align:right;color:var(--muted)}a{color:var(--accent)}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0}.row code{flex:1;min-width:200px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;overflow:auto;white-space:nowrap;font-size:13px}
.hint{color:var(--muted);font-size:14px}footer{margin-top:56px;text-align:center;color:var(--muted);font-size:14px}${CAROUSEL_CSS}
</style></head><body><main>
<header><h1>${esc(name)}</h1><p class="sub">${esc(desc).slice(0, 220)}</p>
<div class="actions"><a class="btn pri" href="${esc(dest)}" rel="noopener">Open ${esc(name)} →</a>
<a class="btn local" href="./" title="Show this folder in your browser's file view">Open folder</a><button class="btn local" type="button" data-copy-path>Copy folder path</button></div></header>

<section><h2>Cards</h2><div class="cc" data-cc><div class="cc-stage" tabindex="0"><div class="cc-track">
${cards.map((c, i) => `<figure class="cc-card" data-label="${label(c)}"><img src="${esc(c.file)}" alt="${label(c)} card" width="720" height="900"${i > 2 ? ' loading="lazy"' : ''} draggable="false"></figure>`).join('\n')}
</div></div><div class="cc-controls"><button class="cc-btn" data-prev type="button" aria-label="Previous card">←</button><div class="cc-dots">${cards.map((c, i) => `<button class="cc-dot" type="button" aria-label="Card ${i + 1}"></button>`).join('')}</div><button class="cc-btn" data-next type="button" aria-label="Next card">→</button></div>
<div class="cc-label"></div></div></section>

${og ? `<section><h2>Link preview</h2><img class="og" src="${esc(og)}" alt="Link preview image" width="1200" height="630"><p class="hint">This is the image shown when a link to your page is pasted into a chat or a post.</p>
${snippet ? `<pre>${esc(snippet)}</pre>` : ''}</section>` : ''}
${vids ? `<section><h2>Video</h2><div class="vids">${vids}</div></section>` : ''}
<section><h2>Share online</h2>${cloud ? `<p class="hint">Public to anyone with the link. Delete any time with <code>cardset delete</code>.</p>
<div class="row"><code>${esc(cloud.url)}</code><button class="btn" type="button" data-copy="${esc(cloud.url)}">Copy page link</button></div>
<div class="row"><code>${esc(cloud.ogImage)}</code><button class="btn" type="button" data-copy="${esc(cloud.ogImage)}">Copy image link</button></div>` : `<p class="hint">Not uploaded. Run cardset again with cloud sharing on to get a link and an image URL you can use anywhere.</p>`}</section>
<section><h2>Files</h2><table>${fileRows}</table></section>
<footer>Made with <a href="https://opendx.kusaldarshana.com/products/cardset" rel="noopener">cardset</a> · ${esc(meta.generatedAt.slice(0, 10))}</footer></main>
<script>
if (location.protocol === 'file:') document.documentElement.classList.add('is-file');
document.querySelectorAll('[data-copy]').forEach(function (b) { b.addEventListener('click', function () { navigator.clipboard.writeText(b.getAttribute('data-copy')); b.textContent = 'Copied'; }); });
var cp = document.querySelector('[data-copy-path]'); if (cp) cp.addEventListener('click', function () { var p = decodeURIComponent(location.pathname).replace(/^\\/([A-Za-z]:)/, '$1').replace(/[^\\/\\\\]*$/, ''); navigator.clipboard.writeText(p); cp.textContent = 'Copied'; });
${LIVE_JS}
</script></body></html>`;
}
