# Changelog

All notable changes are listed here. Format: [Keep a Changelog](https://keepachangelog.com/), versioning: [SemVer](https://semver.org/).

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
