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

## Known limitation
DNS rebinding between the address check and the browser's own lookup is not yet closed. Do not point cardset at
untrusted URLs on a network with sensitive internal services. This is tracked openly.

## Supported versions
Only the latest release receives fixes.
