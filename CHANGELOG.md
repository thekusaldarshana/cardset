# Changelog

All notable changes are listed here. Format: [Keep a Changelog](https://keepachangelog.com/), versioning: [SemVer](https://semver.org/).

## [0.2.1] - 2026-12-30

### Fixed
- **January Wrapped default year**: `cardset wrapped` without `--year` now defaults to the previous year during January, so GitHub's Sunday-start weekly buckets still have a completed year on January 1–2. A brand-new repo created in January with stats only for the current year falls back to the current year. Explicit `--year` is unchanged; February–December still default to the current year.
- **Wrapped card wording**: the cover headline is `what <repo> shipped.`, and a 1-week streak renders `1 week in a row`.

## [0.2.0] - 2026-12-15

Complete strict TypeScript rewrite of `cardset` with full `.d.ts` type declarations, time/memory optimizations, and verified parity against `v0.1.3`.

### Changed
- **Complete strict TypeScript codebase**: migrated all 26 modules from `.mjs` to strict TypeScript (`strict`, `noUncheckedIndexedAccess`, `noImplicitReturns`, `noUnusedLocals`, `noUnusedParameters`, `isolatedModules`, `verbatimModuleSyntax`) compiling to ESM `dist/*.js` + `dist/*.d.ts` (`bin.cardset` → `dist/bin.js`, `exports["."].types` → `dist/index.d.ts`).
- **Viewport-isolated concurrent card rendering** (`src/render.ts`): groups cards by viewport dimensions (`1080×1350` vs `1200×630`) into dedicated locked-down `BrowserContext` pools with bounded concurrency (`min(4, cpus)`) and clean per-worker `about:blank` document resets, delivering faster multi-card renders with zero mixed-viewport surface artifacts.
- **Zero-temp-file frame-deduplicated carousel video** (`src/carousel-video.ts`): reuses static held frames (>55% fewer Chromium screenshots) and pipes MJPEG frames directly into `ffmpeg` stdin with leak-free backpressure (`O(1)` RAM, zero temp disk I/O, overlapped capture + H.264 encoding).
- **Streaming cloud hashing & lazy uploads** (`src/cloud.ts`): hashes files via `fs.createReadStream` and reads per-worker lazily during upload instead of buffering entire packs in memory.
- **Bounded `O(1)` TTL-LRU caching & hardened networking** (`src/utils.ts`, `src/net.ts`, `src/brand.ts`): caps DNS (60s TTL) and font caches for long-lived MCP processes, deduplicates in-flight font fetches, enforces single total redirect-chain timeouts, cancels redirect bodies, and rejects oversized `Content-Length` headers before streaming.
- **Parallel extraction & tighter hot loops**: concurrent GitHub metadata/commit/avatar extraction with zero-allocation `Uint32Array(4096)` colour quantization; memoized ancestor background walks and parallel favicon/screenshot capture in `extractSite`; `O(N)` single-pass `wrappedStats`; async non-blocking `makeReel` (`spawn`); 8-bit quantized binary-search `ensureContrast` with `SRGB_LUT`.
- **Fail-fast validation before Chromium launch** (`src/index.ts`): invalid modes (`wrapped <url>`) and blocked private/SSRF URLs now fail immediately without spawning Chromium.

### Fixed
- **Playwright Chromium auto-installer** (`src/browser.ts`, `src/cli/main.ts`): resolved `playwright-core` CLI via exported `package.json#bin` instead of the unexported `playwright-core/cli.js` subpath (which threw `ERR_PACKAGE_PATH_NOT_EXPORTED` under `playwright-core@^1.66.0`), and switched installation to non-blocking `spawn` so the progress spinner remains responsive.
- **POSIX long `TMPDIR` guard** (`src/browser.ts`): automatically falls back to writable `/tmp` when `TMPDIR` exceeds 50 characters so Chromium's `SingletonSocket` does not crash on the 108-byte Unix socket path limit.

### Verified Benchmarks (`v0.1.3` JS vs `v0.2.0` TS)
- **Performance**: Repo default pack `-35%` CPU (`4.53s → 2.96s`) & up to `-41%` wall time (`6.6s → 3.9s`); Repo `--all` (13 PNGs + 2 MP4s) `-21%` to `-45%` wall time (`37.2s → 29.4s` / `58.5s → 32.1s`); Site video (`--reel --carousel`) `-28%` to `-31%` wall time (`16.4s → 11.9s` / `18.2s → 12.6s`); SSRF fast-fail `-34%` wall time (`557ms → 366ms`, zero Chromium launch).
- **Accuracy & Parity**: `20/20` repo & wrapped PNGs pixel-identical (`AE = 0`); `8/8` repeated site renders `0` pixel diffs; `100%` `ffprobe` video metadata parity (`1080×1920` / `1280×720`, `h264`, `yuv420p`, `30fps`, exact frame counts & durations); `56/56` CLI, `52/52` SSRF, `9/9` real-PTY TUI, and full stdio MCP JSON-RPC parity; `32/32` automated tests passing.

## [0.1.3] - 2026-12-13

### Changed
- Upload and delete errors are phrased for users ("Cardset Cloud is not reachable right now…") and never name the storage provider.
- Both pages carry a cardset tab icon in the creation's accent colour.

## [0.1.2] - 2026-12-13

### Changed
- The CLI, MCP tool and hosted-page footer say "cardset cloud" instead of naming a domain.

## [0.1.1] - 2026-12-13

### Changed
- The guided flow asks where the source comes from first: this folder, one of your GitHub repositories, any public repository, or a website.
- `index.html` and the hosted page now share one layout: cardset header and footer, source links, fixed-size videos, the link-preview snippet. The link-preview image no longer squeezes.
- Uploads send the project name as the title, plus links (repo, website, owner) and the full brand palette so the hosted page matches.

## [0.1.0] - 2026-12-13

### Added
- `cardset delete <link-or-id>`: removes an online copy. Accepts a creation URL or a 12-character id, asks for confirmation (`--yes` required without a terminal), looks for the token in `--token`, `CARDSET_DELETE_TOKEN`, the per-user registry, then a matching `cardset.json`; explains 401/403/404/429/5xx and the lost-token route. `cardset delete --list` shows creations saved on this computer.
- Uploads save the delete token in `cardset.json` and in `~/.config/cardset/creations.json` (both `0600`). `--json` output carries `cloud.id` and `cloud.deleteCommand`; the token only with `--show-token`.

### Changed
- Cloud upload uses the direct-upload flow (manifest → signed tickets → finalize), so packs with video work; files over the server limits are refused before sending.
- The token file moved from `.cardset-cloud.json` to `cardset.json`.

## [0.0.4] - 2026-12-12

### Added
- `index.html`: one page replaces `pack.html` and `share.html`. It has the signature 3D coverflow carousel, the link-preview image, the videos, the file list, an Open folder button, and the share links. It opens in your default browser when a terminal run finishes (`--no-open` to skip), and the link is printed.
- **Everything** option in the guided flow, and `--all`: launch cards, year in review, reel and carousel video together.
- `--carousel`: `carousel.mp4`, one full turn of the coverflow as a deterministic 16:9 video.
- **Cloud links**: the media is uploaded to OpenDX for a shareable page, an `og.png` URL and per-file URLs. On by default when a human is at a terminal; off with `--no-cloud`; private repos are never uploaded unless you say `--cloud`; scripts and the MCP server must opt in. `cardset delete <folder>` removes it.
- The repo step shows whether GitHub calls use your login and how many requests are left.

### Changed
- Output goes to `./cardset/out/<owner>/<repo>/` (websites: `./cardset/out/sites/<host>/`).
- Year-in-review cards are named `year-<n>-<id>.png`.
- The MCP `cardset_generate` tool gains `mode: "all"`, `carousel`, `cloud`, and returns the page path and links.

## [0.0.3] - 2026-12-12

### Added
- `cardset mcp`: an MCP server over stdio with `cardset_generate`, `cardset_list_repos` and `cardset_doctor`. `--allow-local` is intentionally not reachable through it.
- When signed in to GitHub (token or `gh`), the guided flow lists your repositories, private and organisation ones included, with search as you type.
- A private-repo warning in the summary.

### Fixed
- Stray "unsettled top-level await" warning when an MCP host closes the pipe.

## [0.0.2] - 2026-12-12

### Added
- A redesigned command line built on `@clack/prompts`: logo, guided flow (source, mode, extras, note, host, folder), summary and confirm, live progress with timings, file list with sizes, and next steps.
- `cardset` with no arguments starts the guided flow; it offers the current repo when run inside a GitHub clone.
- Offers to download Chromium on first run instead of failing.
- `--yes`/`-y`, `--no-share`, `--version`/`-v`, and short flags `-o`, `-n`.
- A reworked `--help`.
- `GH_TOKEN` support, and the logged-in `gh` CLI's token is used automatically when present.
- `generate()` accepts `onStep` and `share` for embedding.

### Fixed
- `cardset wrapped` failed with "No commit statistics" on small or young repos. GitHub rate-limit errors were being swallowed and read as "no data". They now surface with a fix, and a commits-API fallback fills in when GitHub's own weekly stats are empty.
- Non-interactive output, exit codes and `--json` are unchanged; unknown flags now exit with code 2 and a clear message.

## [0.0.1] - 2026-12-12

First public release.

### Added
- Card packs from a GitHub repo, a live URL, or the current git repo (`cardset <input>`).
- Brand matching from computed styles, header bars and page background, with enforced contrast.
- 1200×630 link-preview image and a static, script-free `share.html`.
- `cardset wrapped <repo>`: year-in-review pack.
- `--reel`: silent 9:16 MP4 with seeded-random transitions (needs FFmpeg).
- SSRF guard for private and metadata addresses; render page limited to `data:` URIs.
- `--json` output and an agent skill.
