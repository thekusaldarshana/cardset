import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildBrand, resolveFont } from './brand.js';
import { launch, NoBrowserError } from './browser.js';
import { renderCarouselVideo } from './carousel-video.js';
import { CloudError, uploadCreation } from './cloud.js';
import { resolveWrappedYear } from './default-year.js';
import { extractRepo, parseRepoRef, rateLimitInfo, RateLimitError } from './extract-repo.js';
import { extractSite } from './extract-site.js';
import { assertPublicUrl, BlockedUrlError } from './net.js';
import { buildPage } from './page.js';
import { makeReel } from './reel.js';
import { renderAll } from './render.js';
import { ogCard, repoCards, siteCards } from './templates.js';
import type {
  CardPack,
  CardsetMeta,
  CarouselVideoResult,
  CloudRecord,
  GenerateOptions,
  GenerateResult,
  InputClassification,
  ProjectLink,
  ReelResult,
  RenderItem,
  RepoData,
  SiteData,
  StepId,
  VideoEntry,
  WrappedCardPack,
} from './types.js';
import { getErrorCode, getErrorMessage, safeSegment } from './utils.js';
import { wrappedCards } from './wrapped.js';

export * from './types.js';
export { BlockedUrlError, CloudError, NoBrowserError, RateLimitError };

export async function classify(input: string): Promise<InputClassification> {
  const s = String(input).trim();
  try {
    const st = await fs.stat(s);
    if (st.isDirectory()) {
      const remote = execFileSync('git', ['-C', s, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
      const ref = parseRepoRef(remote.replace(/^git@github\.com:/, 'https://github.com/'));
      if (!ref) throw new Error(`Local repo's origin is not on GitHub: ${remote}`);
      return { type: 'repo', value: `${ref.owner}/${ref.name}` };
    }
  } catch (e) {
    const code = getErrorCode(e);
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw e;
  }
  if (/^https?:\/\/(www\.)?github\.com\//i.test(s) || (!/^https?:/i.test(s) && parseRepoRef(s))) {
    const ref = parseRepoRef(s);
    if (ref) return { type: 'repo', value: `${ref.owner}/${ref.name}` };
  }
  return { type: 'site', value: /^https?:\/\//i.test(s) ? s : `https://${s}` };
}

// ./cardset/out/<owner>/<repo>/ for repos, ./cardset/out/sites/<host>/ for websites.
export async function defaultOutFor(input: string): Promise<string> {
  const k = await classify(input).catch(() => null);
  if (k?.type === 'repo') {
    const [o, n] = k.value.split('/');
    return path.join('cardset', 'out', safeSegment(o ?? 'owner'), safeSegment(n ?? 'repo'));
  }
  if (k?.type === 'site') {
    let h = k.value;
    try {
      h = new URL(k.value).host;
    } catch {
      // keep raw value
    }
    return path.join('cardset', 'out', 'sites', safeSegment(h));
  }
  return path.join('cardset', 'out', safeSegment(input));
}

export async function generate(
  input: string,
  {
    out,
    note,
    brandOverride = {},
    allowLocal = false,
    attribution = true,
    baseUrl,
    browser: given,
    mode = 'pack',
    reel = false,
    carousel = false,
    seed,
    year: requestedYear,
    share = true,
    cloud = false,
    cloudUrl,
    onStep = () => {},
  }: GenerateOptions,
): Promise<GenerateResult> {
  const t0 = Date.now();
  const timings: Record<string, number> = {};
  const lap = (k: string): void => {
    timings[k] = Date.now() - t0;
  };

  // onStep(id, 'start' | 'done' | 'fail', detail): lets a UI show progress without the engine knowing about any UI.
  const step = async <T>(id: StepId, fn: () => Promise<T>, detail: (r: T) => unknown = () => undefined): Promise<T> => {
    onStep(id, 'start');
    try {
      const r = await fn();
      onStep(id, 'done', detail(r));
      return r;
    } catch (e) {
      onStep(id, 'fail', getErrorMessage(e));
      throw e;
    }
  };

  // Classify and validate inputs BEFORE spawning Chromium so blocked/invalid inputs fail in <1ms with zero RAM cost.
  const kind = await classify(input);
  if (mode === 'wrapped' && kind.type !== 'repo') {
    throw new Error('wrapped mode needs a GitHub repo (or a local clone of one) for now.');
  }
  if (kind.type === 'site') {
    await assertPublicUrl(kind.value, { allowLocal });
  }

  const browser = given || (await step('browser', () => launch()));
  const notes: string[] = [];
  try {
    let repo: RepoData | null = null;
    let site: SiteData | null = null;

    if (kind.type === 'repo') {
      repo = await step(
        'repo',
        () => extractRepo(browser, kind.value),
        r => ({
          name: r.fullName,
          stars: r.stars,
          language: r.primaryLanguage,
          weeklySource: r.weeklySource,
          rate: rateLimitInfo(),
        }),
      );
      lap('repo');
      if (repo.homepage && /^https?:\/\//i.test(repo.homepage)) {
        const homepage = repo.homepage;
        try {
          site = await step('site', () => extractSite(browser, homepage, { allowLocal }), () => ({ url: homepage }));
          lap('homepage');
        } catch (e) {
          notes.push(`Homepage skipped (${homepage}): ${getErrorMessage(e)}`);
        }
      }
    } else {
      site = await step('site', () => extractSite(browser, kind.value, { allowLocal }), () => ({ url: kind.value }));
      lap('site');
    }

    if (repo && !repo.avatar) {
      notes.push(`Owner avatar unavailable (${repo.avatarError || 'unknown'}); cards render without it.`);
    }
    if (site?.partial) {
      notes.push('Site was slow to load; extracted from a partially loaded page.');
    }

    const { brand, font } = await step(
      'brand',
      async () => {
        const b = buildBrand({ site, repo, override: brandOverride });
        return { brand: b, font: await resolveFont(browser, b.families.heading) };
      },
      r => ({ accent: r.brand.accent, mode: r.brand.mode, font: r.font.family }),
    );
    lap('brand');

    // Card sets: the launch pack, the year in review, or both ('all'; the year part needs a GitHub repo and some commits).
    if (mode === 'wrapped' && !repo) {
      throw new Error('wrapped mode needs a GitHub repo (or a local clone of one) for now.');
    }

    interface BuiltSet {
      readonly key: 'pack' | 'year';
      readonly prefix: 'card' | 'year';
      readonly title: string;
      readonly pack: CardPack | WrappedCardPack;
    }

    const year = resolveWrappedYear(requestedYear, repo);

    const sets: BuiltSet[] = [];
    if (mode !== 'wrapped') {
      const pack = repo
        ? await repoCards({ repo, site, brand, font, note, attribution })
        : await siteCards({ site: site!, brand, font, note, attribution });
      sets.push({ key: 'pack', prefix: 'card', title: 'Launch cards', pack });
    }
    if (repo && (mode === 'wrapped' || mode === 'all')) {
      try {
        sets.push({
          key: 'year',
          prefix: 'year',
          title: `${year} in review`,
          pack: await wrappedCards({ repo, brand, font, attribution, year }),
        });
      } catch (e) {
        if (mode === 'wrapped') throw e;
        notes.push(`Year in review skipped: ${getErrorMessage(e)}`);
      }
    }

    const main = sets[0]!.pack;
    const items: RenderItem[] = sets.flatMap(st =>
      st.pack.cards.map(c => ({
        id: c.id,
        set: st.key,
        label: `${st.title} · ${c.id}`,
        file: `${st.prefix}-${c.page}-${c.id}.png`,
        w: st.pack.W,
        h: st.pack.H,
        html: st.pack.shell(c),
      })),
    );
    const cardItems = items.length;
    const ogNote =
      main.kind === 'wrapped'
        ? note || `${year} in review: ${(main as WrappedCardPack).stats.commits} commits, ${(main as WrappedCardPack).stats.active} active weeks.`
        : note;
    if (share) {
      items.push({
        id: 'og',
        file: 'og.png',
        w: 1200,
        h: 630,
        html: ogCard({
          kind: main.kind === 'wrapped' ? 'repo' : main.kind,
          repo,
          site,
          brand,
          font,
          note: ogNote,
          attribution,
        }),
      });
    }

    const rendered = await step('render', () => renderAll(browser, items, out), r => ({ count: r.length }));
    lap('render');
    const cardFiles = rendered.slice(0, cardItems);

    const videos: VideoEntry[] = [];
    let reelInfo: ReelResult | null = null;
    let carouselInfo: CarouselVideoResult | null = null;
    if (reel) {
      try {
        // One reel across every card (launch cards, then the year in review when 'all').
        reelInfo = await step(
          'reel',
          () =>
            makeReel({
              files: cardFiles.map(r => r.file),
              out: path.join(out, 'reel.mp4'),
              seed: seed || String(input),
              bg: brand.bg,
            }),
          r => ({ transitions: r.transitions }),
        );
        videos.push({ file: 'reel.mp4', label: 'Reel (9:16)', tall: true, poster: path.basename(cardFiles[0]!.file) });
      } catch (e) {
        notes.push(`Reel skipped: ${getErrorMessage(e)}`);
      }
    }
    if (carousel) {
      try {
        carouselInfo = await step(
          'carousel',
          () =>
            renderCarouselVideo(browser, {
              cards: cardFiles.map(r => r.file),
              out: path.join(out, 'carousel.mp4'),
              bg: brand.bg,
              fg: brand.fg,
              muted: brand.muted,
              caption: repo ? repo.fullName : new URL(site!.finalUrl).host,
              onProgress: p => onStep('carousel', 'progress', { pct: Math.round(p * 100) }),
            }),
          r => ({ seconds: r.seconds, cards: r.cards }),
        );
        videos.push({ file: 'carousel.mp4', label: 'Carousel, one full turn (16:9)' });
      } catch (e) {
        notes.push(`Carousel video skipped: ${getErrorMessage(e)}`);
      }
    }

    const issues = rendered.flatMap(r => r.issues.map(i => `${r.id}: ${i}`));
    const meta: CardsetMeta = {
      input,
      kind: main.kind,
      link: main.link,
      generatedAt: new Date().toISOString(),
      brand,
      font: { family: font.family, source: font.source },
      source: repo
        ? {
            repo: repo.fullName,
            stars: repo.stars,
            forks: repo.forks,
            contributors: repo.contributors,
            commits: repo.commits,
            homepage: repo.homepage || null,
            weekly: repo.weekly,
          }
        : { url: site!.finalUrl, status: site!.status, h1: site!.h1, ogTitle: site!.ogTitle },
      note: note || undefined,
      cards: rendered.map(r => ({ id: r.id, set: r.set, file: path.basename(r.file), w: r.w, h: r.h })),
      definitions: repo
        ? {
            commits: 'Total commits on the default branch, merge commits INCLUDED (from the GitHub commits API).',
            weeklyCommits:
              'Per-week commits EXCLUDING merge commits, bucketed by author date, weeks start Sunday UTC (GitHub commit_activity, or counted from the commits API when that is empty; verified against raw git).',
            contributors: 'GitHub contributor count including anonymous (email-only) contributors.',
          }
        : undefined,
      reel: reelInfo,
      carousel: carouselInfo,
      issues,
      notes: [...notes, ...brand.notes],
      timingsMs: timings,
    };

    const name = repo ? repo.name : site!.siteName || new URL(site!.finalUrl).host;
    const title = repo
      ? `${repo.name}${repo.description ? ` — ${repo.description}` : ''}`
      : site!.ogTitle || site!.h1 || site!.title || name;
    const desc =
      note || (repo ? repo.description || `${repo.fullName} on GitHub` : site!.ogDescription || site!.description || '');

    // Where to find the project: the repo, its homepage, its owner on GitHub (or the site itself). Shown on both pages.
    const links: ProjectLink[] = repo
      ? [
          { label: 'Repository', url: main.link },
          ...(repo.homepage && /^https?:\/\//i.test(repo.homepage) ? [{ label: 'Website', url: repo.homepage }] : []),
          { label: `@${repo.fullName.split('/')[0]} on GitHub`, url: `https://github.com/${repo.fullName.split('/')[0]}` },
        ]
      : [{ label: 'Website', url: site!.finalUrl }];

    const base = baseUrl ? baseUrl.replace(/\/?$/, '/') : null;
    if (share && !base && !cloud) {
      meta.notes.push(
        'No --base-url given: the page uses a relative og:image, which link-preview crawlers will NOT resolve. Turn on cloud sharing, or re-run with --base-url https://where-you-host-it/',
      );
    }

    // Cloud sharing: upload the media (never HTML) and get links back. A failure never loses the local result.
    let cloudRec: CloudRecord | null = null;
    if (cloud && repo?.private && cloud !== 'force') {
      const privMsg = 'Not uploaded: this repo is private. Use --cloud to upload it anyway.';
      notes.push(privMsg);
      meta.notes.push(privMsg);
      cloud = false;
    }
    if (cloud) {
      const names = [...rendered.map(r => path.basename(r.file)), ...videos.map(v => v.file)];
      try {
        cloudRec = await step(
          'cloud',
          () => uploadCreation({ outDir: out, names, meta, title: name, description: desc, links, url: cloudUrl }),
          r => ({ url: r.url }),
        );
      } catch (e) {
        const msg = getErrorMessage(e);
        notes.push(`Not uploaded to Cardset Cloud. ${msg}`);
        meta.notes.push(`Not uploaded to Cardset Cloud. ${msg} Your files are saved locally.`);
      }
    }
    if (cloudRec?.notes) {
      for (const n of cloudRec.notes) {
        notes.push(n);
        meta.notes.push(n);
      }
      delete cloudRec.notes;
    }
    meta.cloud = cloudRec;

    const ogUrl = !share ? null : base ? `${base}og.png` : cloudRec ? cloudRec.ogImage : 'og.png';
    const snippetOg = ogUrl && ogUrl.startsWith('http') ? ogUrl : 'https://YOUR-SITE/og.png';
    const snippet = share
      ? `<meta property="og:image" content="${snippetOg}">\n<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">\n<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:image" content="${snippetOg}">`
      : null;
    if (share) {
      await fs.writeFile(
        path.join(out, 'snippet.html'),
        `<!-- Paste into the <head> of YOUR OWN page (tapping the preview then goes straight to your site). Upload og.png first. Tapping a link preview opens the URL that was POSTED; the image only decorates it. -->\n${snippet}\n`,
      );
    }

    const mediaNames = [
      ...rendered.map(r => path.basename(r.file)),
      ...videos.map(v => v.file),
      ...(share ? ['snippet.html'] : []),
    ];
    const sizes = await Promise.all(
      mediaNames.map(async n => ({ name: n, bytes: (await fs.stat(path.join(out, n))).size })),
    );
    const pageCards = rendered
      .filter(r => r.id !== 'og')
      .map(r => ({ file: path.basename(r.file), id: r.id, label: r.label }));

    const pagePath = path.join(out, 'index.html');
    const jsonPath = path.join(out, 'cardset.json');
    const pageHtml = buildPage({
      meta,
      name,
      title,
      desc,
      cards: pageCards,
      og: share ? 'og.png' : null,
      videos,
      files: sizes,
      dest: main.link,
      ogUrl,
      base,
      cloud: cloudRec,
      snippet,
      links,
    });
    // The delete token lives only in cardset.json (owner-only file), never in index.html, snippet.html or anything we return.
    const jsonContent = JSON.stringify(
      cloudRec ? { ...meta, cloud: { ...cloudRec, deleteToken: cloudRec.deleteToken } } : meta,
      null,
      2,
    );

    await Promise.all([
      fs.writeFile(pagePath, pageHtml),
      fs.writeFile(jsonPath, jsonContent, cloudRec ? { mode: 0o600 } : undefined),
    ]);
    if (cloudRec) await fs.chmod(jsonPath, 0o600);

    const [pageStat, jsonStat] = await Promise.all([fs.stat(pagePath), fs.stat(jsonPath)]);
    const outputs = [
      ...sizes,
      { name: 'index.html', bytes: pageStat.size },
      { name: 'cardset.json', bytes: jsonStat.size },
    ];

    return {
      ...meta,
      outDir: out,
      files: rendered.map(r => r.file),
      videos: videos.map(v => path.join(out, v.file)),
      page: pagePath,
      outputs,
    };
  } finally {
    if (!given) await browser.close();
  }
}
