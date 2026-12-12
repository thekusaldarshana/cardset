# Changelog

All notable changes are listed here. Format: [Keep a Changelog](https://keepachangelog.com/), versioning: [SemVer](https://semver.org/).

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
