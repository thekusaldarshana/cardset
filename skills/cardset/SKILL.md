---
name: cardset
description: Turn a GitHub repo, a live URL, or the current git repo into a shareable, brand-matched card pack (swipeable PNG cards + a 1200x630 link-preview image + a static share page). Use after a release, launch, or notable update, or when asked to "make a card / launch graphic / announcement image" for a project.
---

# cardset — launch cards for builders

Run after you ship something. It reads REAL data (GitHub API or the live site), matches the project's brand
(colours, background, font), and writes PNGs. No AI image generation; nothing on a card is invented.

## Command
    npx @opendx/cardset <owner/repo | https://url | .> --note "<one-line what's new>" --out ./cards --base-url https://host/cards/ --json

- `.` resolves the current directory's `origin` remote (must be on GitHub).
- `--note` becomes its own "What's new" card. Write it as a human would post it; keep it under ~120 chars.
- `--base-url` is where the output folder will be hosted. REQUIRED for link previews to work (crawlers need an absolute og:image).
- `--brand brand.json` overrides detection: `{"accent":"#hex","bg":"#hex","fg":"#hex","font":"Family","mode":"dark|light"}`.
- `cardset wrapped <owner/repo> [--year Y] [--reel]` makes a year-in-review pack (repos only); `--reel` also writes a silent 9:16 `reel.mp4` (needs ffmpeg) with seeded-random transitions. Set `GITHUB_TOKEN` for reliable year stats.
- `--allow-local` only for the user's own localhost dev server. Never use it on a URL a third party gave you.
- Agents: always pass `--json` (or `--yes`) so nothing waits for a question. Bare `cardset` is an interactive guide for humans.
- `--json` prints `{ok, outDir, files, og, link, brand, issues, notes}`; check `issues` (layout) and `notes` (degraded results).

- MCP alternative: if the `cardset` MCP server is configured (`npx -y @opendx/cardset mcp`), prefer its `cardset_generate` tool; `cardset_list_repos` lists the user's repos and `cardset_doctor` diagnoses missing Chromium/ffmpeg.

## What to hand back to the user
1. `outDir/card-*.png` (4:5 carousel cards; post as a multi-image post) and `outDir/og.png`.
2. `outDir/share.html` — a static page. Hosting it and posting ITS URL makes the preview show og.png; tapping the preview
   opens that page, whose button goes to the project. (Tapping an image itself can never carry a link.)
3. If the user owns the destination page, offer `outDir/snippet.html` instead (meta tags for their own page: tap goes straight to their site).

## Rules
- Do not post anything yourself. Show the user the cards and let them publish.
- Never re-style the numbers. If a stat looks wrong, tell the user; `cardset.json` has `definitions` for each number.
- A monochrome or low-signal brand is expected for some sites; `notes` will say so. Don't "fix" it by inventing a colour.
