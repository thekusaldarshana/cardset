<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
  <img alt="cardset: your repo's release, as a swipeable card pack" src="docs/assets/banner-light.svg" width="100%">
</picture>

**Turn a GitHub repo or a live site into a brand-matched card pack, a link-preview image, and a silent reel.**
No AI-drawn images. Every number comes from GitHub or the page itself.

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![CI](https://github.com/thekusaldarshana/cardset/actions/workflows/ci.yml/badge.svg)](https://github.com/thekusaldarshana/cardset/actions/workflows/ci.yml)

[Quick start](#quick-start) · [Usage](#usage) · [How it works](#how-it-works) · [For agents](#for-ai-agents) · [MCP](#mcp-server) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)
</div>

---

You shipped something. The usual way to show it is an ugly screenshot. `cardset` reads the real data, copies the
project's look (accent colour, background, font), and renders swipeable 4:5 PNG cards, a 1200×630 link preview, and a
static share page. It runs on your machine: no account, no server, no image model.

<p align="center"><img alt="Four example cards for rebadge: cover, numbers, commits this year, weekly rhythm" src="docs/assets/cards.png"></p>

<sub>Real output for [rebadge](https://github.com/thekusaldarshana/rebadge) from public GitHub data (the blue is the repo's language colour, picked by the tool).</sub>

<table>
<tr>
<td width="62%">

**What you get from one command**

- 5–7 portrait cards: cover, numbers, momentum, stack, what's new, live preview, call to action
- `index.html`: one page with everything: the cards in a 3D coverflow carousel, the link-preview image, the videos, the file list, and an Open folder button. It opens in your browser when the run finishes
- `og.png`: the 1200×630 image a link preview shows
- `wrapped` mode: a year-in-review pack (or `--all` for launch cards and year in review together)
- `--reel`: a silent 9:16 `reel.mp4` with transitions chosen by a seeded random generator
- `--carousel`: `carousel.mp4`, one full turn of the coverflow as a 16:9 video
- A shareable link and an image URL you can use anywhere (on by default at a terminal, off with `--no-cloud`)

</td>
<td width="38%" align="center">
<img alt="Animated preview of a generated reel: cards cross-fading between a cover, a commit count and a weekly bar chart" src="docs/assets/reel.gif" width="200">
</td>
</tr>
</table>

## Why cardset

| | |
|---|---|
| **True numbers only** | Stars, commits, weeks, releases come from the GitHub API. Nothing is written by a model, so nothing can be invented. Definitions are printed on the cards and saved in `cardset.json`. |
| **Looks like the project** | Accent, background and font are read from the repo's homepage styles (or its avatar and language colour) and forced to stay readable. |
| **Deterministic** | Same input, same cards. The reel's transitions are seeded from the project name, so re-running gives the same video. |
| **Safe to point at strangers' URLs** | Private and cloud-metadata addresses are blocked on every redirect and sub-request. The render page can only load `data:` URIs. Scraped text is HTML-escaped. |
| **Agent-ready** | `--json` output and a ready-made [skill](skills/cardset/SKILL.md) so a coding agent can make the pack after each release. |

## Quick start

**Needs:** Node.js 20 or newer, and a Chromium browser. FFmpeg is optional (only for `--reel`).

```bash
npm install -g @opendx/cardset
npx playwright-core install chromium     # once, if you have no Chrome/Chromium installed
cardset                                   # guided: it asks, you pick
cardset thekusaldarshana/rebadge          # or go straight there
```

Run bare `cardset` in a terminal and it walks you through it. If you are signed in to GitHub (a `GITHUB_TOKEN`, or the `gh` CLI), it lists your repositories, private and organisation ones included, with search as you type. Then: source, what to make, extras, a summary, then a confirm. Open `pack.html` in the output folder to see everything, or post the PNGs directly.

<p align="center"><img src="docs/assets/cli-flow.png" alt="The guided cardset flow: logo, source, mode, extras, summary and confirmation" width="760"></p>
<p align="center"><img src="docs/assets/cli-result.png" alt="Live progress with timings, the list of files written, and next steps" width="760"></p>

<details>
<summary>Without installing</summary>

```bash
npx @opendx/cardset thekusaldarshana/rebadge --out ./rebadge-cards
```
</details>

<details>
<summary>Use a Chrome/Chromium you already have</summary>

`cardset` looks for Playwright's cached Chromium, then `/usr/bin/chromium`, `/usr/bin/chromium-browser`,
`/usr/bin/google-chrome`. To point at another binary: `CARDSET_CHROME=/path/to/chrome cardset …`
</details>

## Usage

```bash
cardset                                      # guided mode (needs a terminal)
cardset <owner/repo | https://url | .> [options]
cardset wrapped <owner/repo> [--year 2026] [--reel]
```

Flags answer questions ahead of time: the guided flow only asks about what you did not pass. Add `--yes` to skip every question and the confirmation. With no terminal (CI, pipes, agents) it never prompts and prints plain lines, or JSON with `--json`.

| Option | What it does |
|---|---|
| `-o, --out <dir>` | Output folder (default `./cardset/out/<owner>/<repo>`, or `./cardset/out/sites/<host>`) |
| `-n, --note "<text>"` | Adds a "What's new" card with your own words |
| `--brand <file>` | Override detection: `{ "accent":"#hex","bg":"#hex","fg":"#hex","font":"Family","mode":"dark\|light" }` |
| `--base-url <url>` | Where you will host the folder. Needed so link previews get an absolute `og:image` |
| `--reel` | Also write `reel.mp4` (1080×1920, silent, needs FFmpeg) |
| `--seed <text>` | Change the reel's transition choices |
| `--year <YYYY>` | (`wrapped`) year to review; defaults to the previous year in January and the current year otherwise |
| `--all` | Everything: launch cards, year in review, reel and carousel video |
| `--carousel` | Also write `carousel.mp4` (1280×720): one full turn of the coverflow. Needs FFmpeg |
| `--no-cloud` / `--cloud` | Skip the upload / upload even without a terminal or for a private repo |
| `--show-token` | With `--json`: also print the online delete token (secret) |
| `cardset delete <link-or-id>` | Remove the online copy (`--yes`, `--token`, `--list`, `--json`) |
| `--no-open` | Do not open the page in your browser when done |
| `--no-share` | Skip `og.png` and `snippet.html` |
| `-y, --yes` | No questions, use flags and defaults |
| `--allow-local` | Allow `localhost` / private URLs, for your own dev server only |
| `--no-attribution` | Hide the small "made with cardset" footer |
| `--json` | Machine-readable result for scripts and agents |

**A site instead of a repo:** `cardset https://your-site.dev --note "v2 is live"`.
**Current repo:** `cardset .` (reads the `origin` remote; it must be on GitHub).

`GITHUB_TOKEN` or `GH_TOKEN` (or a logged-in `gh` CLI, which cardset picks up on its own) raises GitHub's anonymous limit from 60 to 5,000 requests an hour. Without one, `wrapped` falls back to counting commits itself; if GitHub's limit is hit, you get an error that says so and how to fix it.

### Share it: cloud links

At a terminal, cardset uploads the media to Cardset Cloud and gives you three things you can use anywhere: a page (`https://opendx.kusaldarshana.com/cardset/creations/<id>`), an image URL (`…/og.png`) for link previews, and a URL per file. Pasting the page link into a chat or a post shows the preview image.

- **What is uploaded:** only the PNGs and MP4s cardset made, plus a small manifest (title, brand colours, file hashes). Never HTML, never your source code, no account, no tracking. The server builds the page itself.
- **Who can see it:** anyone with the link. Links are unguessable and unlisted, but not private.
- **Private repos are never uploaded** unless you say `--cloud` or answer yes to the prompt.
- **Scripts and agents** (no terminal, `--json`, the MCP server) do not upload unless you pass `--cloud`.
- **Limits:** PNG ≤ 5 MiB, MP4 ≤ 30 MiB, 60 MiB and 24 files in total. Published links do not expire.
- **Turn it off for good:** `--no-cloud`, or `CARDSET_NO_CLOUD=1`.

#### Delete it

```
cardset delete <creation link>   # or just the 12-character id
cardset delete --list                                                    # creations saved on this computer (no network)
```

It asks first; `--yes` skips the question (required without a terminal). Cached copies can linger for up to 5 minutes after a delete, and previews other sites already fetched are out of our hands.

- **Where the delete token lives:** the server shows it once and keeps only a hash, so cardset saves it in two owner-only (`0600`) places: `cardset.json` in the output folder, and `~/.config/cardset/creations.json` (or `$XDG_CONFIG_HOME/cardset/`). It is never printed, and never written to `index.html`, `snippet.html` or the files that are uploaded. Do not commit or share `cardset.json` from a cloud run. `--json --show-token` prints it on request.
- **Token lookup order:** `--token`, `CARDSET_DELETE_TOKEN`, the registry, then a `cardset.json` in the current folder or `--out`.
- **Lost the token?** Email `kusal@kusaldarshana.com` with the link and prove you control the source: a file `cardset-remove-<id>.txt` in the repo's default branch, or at `/.well-known/cardset-remove-<id>.txt` on the site.

Prefer your own hosting? Run with `--base-url https://you.example/cards/`, upload the folder there, and post the URL of `index.html`: its preview shows `og.png`.

## How it works

```
 repo or URL ──► extract ──► brand ──► templates ──► Chromium ──► PNGs + index.html ──► (ffmpeg) reel, carousel video
  GitHub API     stats,      accent,    HTML cards    screenshot     og.png, snippet       (optional) cloud link

  or live page   screenshot  bg, font   per pack      at 1080×1350   cardset.json
```

- **Extract:** GitHub REST API for repos, headless Chromium for sites. Network access is restricted by an SSRF guard.
- **Brand:** colours come from computed styles, header bars and the page background, then contrast is enforced.
- **Render:** the HTML is rendered with only `data:` URLs allowed; fonts are embedded.
- **Honest stats:** weekly commit counts are non-merge commits by author date (GitHub's `commit_activity`). Merge commits are excluded, and the card says so.

## For AI agents

Install the skill into your agents (Claude Code, Codex, Cursor, OpenCode, Antigravity and others) with the open
[skills](https://skills.sh) installer:

```bash
npx skills add thekusaldarshana/cardset -g
```

Or copy the one-prompt setup from the [OpenDX page](https://opendx.kusaldarshana.com/products/cardset). The skill is a
single file, [`skills/cardset/SKILL.md`](skills/cardset/SKILL.md). Installing the npm package alone does not add the
skill. You can also call the CLI directly with `--json`:

```bash
cardset . --note "v1.4: faster cold start" --out ./cards --base-url https://you.example/cards/ --json
```

The output lists the files, detected brand, layout `issues` and degraded-result `notes`.

### MCP server

`cardset mcp` runs cardset as an [MCP](https://modelcontextprotocol.io) server over stdio, so any MCP-capable agent can make cards without shelling out.

```jsonc
{ "mcpServers": { "cardset": { "command": "npx", "args": ["-y", "@opendx/cardset", "mcp"] } } }
```

Claude Code: `claude mcp add cardset -- npx -y @opendx/cardset mcp`

Antigravity (agy): `agy mcp add cardset npx -y @opendx/cardset mcp` (needs cardset ≥ 0.0.3; earlier versions have no `mcp` subcommand and treat `mcp` as a website to render, which fails at browser launch). To run it from a local clone instead (after `npm run build`): `agy mcp add cardset /absolute/path/to/cardset/dist/bin.js mcp`.

| Tool | What it does |
|---|---|
| `cardset_generate` | Make a card pack, link preview, page, wrapped pack, reel, carousel video, and (with `cloud: true`) a share link. Returns file paths, brand, layout issues and notes; `preview: true` also returns the cover card as an image |
| `cardset_list_repos` | List the signed-in user's GitHub repositories (own, collaborator, organisation, private included) |
| `cardset_doctor` | Check Chromium, ffmpeg and GitHub sign-in |

Deliberately not exposed to agents: `--allow-local`. A hostile web page cannot talk an agent into pointing cardset at your localhost or private network.

## Known limits

- Brand colours are a best guess and can be wrong; use `--brand` to fix them.
- Fonts are Latin-subset. Proprietary fonts fall back to Inter.
- `wrapped` covers the last 52 weeks. GitHub's statistics can lag; cardset then counts commits itself (up to 1,000), so very large repos are approximate.
- One gap in the SSRF guard: DNS rebinding between the check and the browser's lookup. Do not run `cardset` against hostile URLs on a network you cannot isolate.
- `wrapped` works for GitHub repos only for now.

## Contributing

Bug reports and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. To report a security
issue, follow [SECURITY.md](SECURITY.md).

```bash
git clone https://github.com/thekusaldarshana/cardset && cd cardset
npm ci && npm test
```

## License

[GNU AGPL-3.0-only](LICENSE). The cards and videos you generate are yours to use and share; the license covers the
`cardset` program, not its output. If you run a modified `cardset` as a network service, AGPL §13 requires offering
that modified source to its users.
