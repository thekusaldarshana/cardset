// The signature coverflow, written once and used twice: live in index.html (animated with requestAnimationFrame)
// and offline by the carousel-video renderer (t is set frame by frame, so the video is deterministic).
// Position model: a card at signed distance d from the centre is posed by interpolating between fixed stops.

export interface CardPose {
  readonly x: number;
  readonly z: number;
  readonly r: number;
  readonly s: number;
  readonly b: number;
  readonly o: number;
  readonly zi: number;
}

// Pure and self-contained on purpose: its compiled JS source is embedded into the generated pages.
export function poseFor(d: number): CardPose {
  const P = [
    { x: 0, z: 70, r: 0, s: 1.12, b: 1, o: 1 },
    { x: 0.793, z: -80, r: 26, s: 0.88, b: 0.82, o: 1 },
    { x: 1.38, z: -220, r: 36, s: 0.72, b: 0.62, o: 1 },
    { x: 1.7, z: -400, r: 40, s: 0.5, b: 0.4, o: 0 },
  ] as const;
  const a = Math.min(Math.abs(d), 3);
  const i = Math.min(Math.floor(a), 2);
  const f = a - i;
  const p = P[i]!;
  const q = P[i + 1]!;
  const L = (u: number, v: number): number => u + (v - u) * f;
  const sg = Math.sign(d);
  return {
    x: sg * L(p.x, q.x),
    z: L(p.z, q.z),
    r: -sg * L(p.r, q.r),
    s: L(p.s, q.s),
    b: L(p.b, q.b),
    o: L(p.o, q.o),
    zi: Math.round(100 - a * 10),
  };
}

// Signed, wrapped distance of card i from the (fractional) centre position t among n cards.
export function wrapDist(i: number, t: number, n: number): number {
  let d = (((i - t) % n) + n) % n;
  if (d > n / 2) d -= n;
  return d;
}

// Applies poses to card elements. `w` is the card width in px (the 290px design is scaled by w / 290).
export const APPLY_JS = `
const poseFor = ${poseFor.toString()};
const wrapDist = ${wrapDist.toString()};
function applyPoses(cards, t, w) {
  const n = cards.length, k = w / 290;
  cards.forEach((el, i) => {
    const p = poseFor(wrapDist(i, t, n));
    el.style.transform = 'translate(-50%,-50%) translate3d(' + (p.x * w).toFixed(2) + 'px,0,' + (p.z * k).toFixed(2) + 'px) rotateY(' + p.r.toFixed(2) + 'deg) scale(' + p.s.toFixed(4) + ')';
    el.style.filter = p.b >= 0.999 ? 'none' : 'brightness(' + p.b.toFixed(3) + ')';
    el.style.opacity = p.o.toFixed(3);
    el.style.zIndex = String(p.zi);
    el.style.pointerEvents = p.o < 0.05 ? 'none' : 'auto';
  });
}`;

export const CAROUSEL_CSS = `
.cc{position:relative;width:100%}
.cc-stage{position:relative;height:min(520px,92vw);perspective:1500px;overflow:hidden;outline:none;--w:290px}
.cc-track{position:absolute;inset:0;transform-style:preserve-3d}
.cc-card{position:absolute;left:50%;top:50%;width:var(--w);margin:0;aspect-ratio:4/5;border-radius:18px;overflow:hidden;cursor:pointer;will-change:transform;box-shadow:0 18px 40px -18px #0009,0 0 0 1px var(--line)}
.cc-card img{display:block;width:100%;height:100%;object-fit:cover;user-select:none;-webkit-user-drag:none}
.cc-controls{display:flex;align-items:center;justify-content:center;gap:14px;margin-top:10px}
.cc-btn{width:38px;height:38px;border-radius:999px;border:1px solid var(--line);background:transparent;color:var(--fg);cursor:pointer;font-size:16px}
.cc-btn:hover{border-color:var(--accent)}
.cc-dots{display:flex;gap:7px;flex-wrap:wrap;justify-content:center;max-width:60%}
.cc-dot{width:8px;height:8px;padding:0;border-radius:999px;border:0;background:var(--line);cursor:pointer;transition:width .3s,background .3s}
.cc-dot[aria-current="true"]{width:26px;background:var(--accent)}
.cc-label{text-align:center;margin-top:10px;color:var(--muted);font-size:14px;min-height:1.4em}
@media (max-width:640px){.cc-stage{--w:210px}}`;

// Live behaviour for index.html. Autoplays, pauses on hover/focus/hidden tab, arrows/dots/keys/swipe, no autoplay under reduced motion.
export const LIVE_JS = `
${APPLY_JS}
document.querySelectorAll('[data-cc]').forEach(function (root) {
  var cards = Array.prototype.slice.call(root.querySelectorAll('.cc-card')), dots = root.querySelectorAll('.cc-dot'), stage = root.querySelector('.cc-stage'), label = root.querySelector('.cc-label');
  var n = cards.length, t = 0, raf = 0, timer = 0, paused = false, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var W = function () { return cards[0].offsetWidth || 290; };
  function paint() {
    applyPoses(cards, t, W());
    var c = ((Math.round(t) % n) + n) % n;
    dots.forEach(function (d, i) { d.setAttribute('aria-current', String(i === c)); });
    if (label) label.textContent = cards[c].getAttribute('data-label') || '';
  }
  function go(target) {
    cancelAnimationFrame(raf);
    var from = t, delta = (((target - from) % n) + n) % n; if (delta > n / 2) delta -= n;
    if (reduce) { t = Math.round(from + delta); paint(); return; }
    var to = from + delta, t0 = performance.now(), D = 720;
    (function step(now) {
      var p = Math.min(1, (now - t0) / D), e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      t = from + (to - from) * e; paint(); if (p < 1) raf = requestAnimationFrame(step);
    })(t0);
  }
  function start() { if (reduce || n < 2) return; clearInterval(timer); timer = setInterval(function () { if (!paused && !document.hidden) go(Math.round(t) + 1); }, 2800); }
  cards.forEach(function (el, i) { el.addEventListener('click', function () { go(i); start(); }); });
  dots.forEach(function (d, i) { d.addEventListener('click', function () { go(i); start(); }); });
  var prev = root.querySelector('[data-prev]'), next = root.querySelector('[data-next]');
  if (prev) prev.addEventListener('click', function () { go(Math.round(t) - 1); start(); });
  if (next) next.addEventListener('click', function () { go(Math.round(t) + 1); start(); });
  stage.addEventListener('keydown', function (e) { if (e.key === 'ArrowLeft') { go(Math.round(t) - 1); start(); } if (e.key === 'ArrowRight') { go(Math.round(t) + 1); start(); } });
  stage.addEventListener('mouseenter', function () { paused = true; }); stage.addEventListener('mouseleave', function () { paused = false; });
  stage.addEventListener('focusin', function () { paused = true; }); stage.addEventListener('focusout', function () { paused = false; });
  var x0 = null; stage.addEventListener('pointerdown', function (e) { x0 = e.clientX; });
  stage.addEventListener('pointerup', function (e) { if (x0 !== null && Math.abs(e.clientX - x0) > 40) { go(Math.round(t) + (e.clientX < x0 ? 1 : -1)); start(); } x0 = null; });
  addEventListener('resize', paint); paint(); start();
});`;
