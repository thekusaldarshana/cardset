#!/usr/bin/env node
import path from 'node:path';
import fs from 'node:fs/promises';
import { generate } from '../src/index.mjs';

const HELP = `cardset [wrapped|year] <github-repo | url | path> [options]
  --out <dir>        output folder (default: ./cardset-out/<name>)
  --note "<text>"    a "what's new" message to put on its own card
  --brand <file>     brand.json override: { "accent":"#hex","bg":"#hex","fg":"#hex","font":"Family","mode":"dark|light" }
  --base-url <url>   where you will host the output folder (makes og:image absolute so link previews work)
  --allow-local      allow localhost / private-network URLs (your own dev server)
  --no-attribution   hide the "made with cardset" footer
  --year <YYYY>      (wrapped) year to review, default current
  --reel             also write reel.mp4 (9:16, silent, seeded-random transitions; needs ffmpeg)
  --seed <text>      reel transition seed (default: derived from the repo/site name)
  --json             machine-readable result on stdout (for agents)`;

const args = process.argv.slice(2);
if (!args.length || args.includes('-h') || args.includes('--help')) { console.log(HELP); process.exit(args.length ? 0 : 1); }
let argv0 = args[0] === 'wrapped' || args[0] === 'year' ? args.shift() : null;
const opt = { mode: argv0 ? 'wrapped' : 'pack',  allowLocal: false, attribution: true }; let input = null, json = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--out') opt.out = args[++i]; else if (a === '--note') opt.note = args[++i];
  else if (a === '--reel') opt.reel = true; else if (a === '--seed') opt.seed = args[++i]; else if (a === '--year') opt.year = +args[++i]; else if (a === '--brand') opt.brandFile = args[++i]; else if (a === '--allow-local') opt.allowLocal = true;
  else if (a === '--base-url') opt.baseUrl = args[++i]; else if (a === '--no-attribution') opt.attribution = false; else if (a === '--json') json = true;
  else if (!input) input = a; else { console.error(`Unexpected argument: ${a}`); process.exit(2); }
}
try {
  if (opt.brandFile) opt.brandOverride = JSON.parse(await fs.readFile(opt.brandFile, 'utf8'));
  opt.out ||= path.join('cardset-out', input.replace(/^https?:\/\//, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60));
  const r = await generate(input, opt);
  if (json) console.log(JSON.stringify({ ok: true, outDir: path.resolve(r.outDir), files: r.files.map(f => path.resolve(f)), og: path.resolve(r.outDir, 'og.png'), link: r.link, brand: { accent: r.brand.accent, bg: r.brand.bg, mode: r.brand.mode, font: r.font.family }, issues: r.issues, notes: r.notes }, null, 2));
  else {
    console.log(`✔ ${r.cards.length} images → ${path.resolve(r.outDir)}`);
    console.log(`  brand: accent ${r.brand.accent} (${r.brand.provenance.accent}), ${r.brand.mode}, font ${r.font.family} [${r.font.source}]`);
    if (r.issues.length) console.log(`  ⚠ layout issues: ${r.issues.join('; ')}`);
    for (const n of r.notes) console.log(`  note: ${n}`);
    console.log(`  share page: ${path.resolve(r.outDir, 'share.html')}`);
  }
} catch (e) {
  if (json) console.log(JSON.stringify({ ok: false, error: e.message, kind: e.name }));
  else console.error(`✖ ${e.name === 'BlockedUrlError' ? 'Blocked: ' : ''}${e.message}`);
  process.exit(1);
}
