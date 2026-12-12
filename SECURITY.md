# Security policy

## Reporting a vulnerability
Please **do not** open a public issue. Use GitHub's private reporting: **Security → Report a vulnerability** on
[this repository](https://github.com/thekusaldarshana/cardset/security/advisories/new). Include what you did, what you expected,
and what happened. You will get a reply within 7 days.

## Scope
cardset fetches pages and renders scraped text, so the interesting areas are:
- the URL guard (`src/net.mjs`): private ranges, redirects, sub-requests, DNS;
- the render sandbox (`src/render.mjs`): the page must only load `data:` URIs;
- HTML escaping of scraped text (`src/templates.mjs`, `src/index.mjs`), and the generated `index.html` (only our own inline script and style, strict CSP). Cloud uploads send media only, never HTML; the server renders its own page.

## Data that leaves your machine
- **Cloud links upload by default when a person runs cardset at a terminal** (not for private repos, scripts, `--json` or the MCP server unless asked). Opt out with `--no-cloud` or `CARDSET_NO_CLOUD=1`.
- What is sent to `https://opendx.kusaldarshana.com` (and the storage it hands out signed upload URLs for): the generated PNG/MP4 files and a manifest (title, description, source name and URL, brand colours, file names, sizes and sha256 hashes). Never HTML, source code or your GitHub token. Links are public to anyone who has them and do not expire until deleted.
- The delete token is stored only in the output folder's `cardset.json` and `~/.config/cardset/creations.json`, both owner-only, and is never printed or embedded in shareable files. Anyone with the token can delete that creation.
- Everything else cardset fetches (GitHub API, the pages you point it at) is read-only.

## Known limitation
DNS rebinding between the address check and the browser's own lookup is not yet closed. Do not point cardset at
untrusted URLs on a network with sensitive internal services. This is tracked openly.

## Supported versions
Only the latest release receives fixes.
