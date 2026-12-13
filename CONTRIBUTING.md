# Contributing to cardset

Thanks for helping. Small, focused pull requests get reviewed fastest.

## Setup
```bash
git clone https://github.com/thekusaldarshana/cardset && cd cardset
npm ci
npm test            # unit and security tests, no network needed
```
You also need a Chromium (`npx playwright-core install chromium`) to run the CLI. FFmpeg is only needed for `--reel`.

## Ground rules
- **Never invent data.** Anything shown on a card must come from GitHub or the scraped page. Add its definition to `definitions` in `src/index.ts` if it could be misread.
- **Security first.** Do not weaken `src/net.ts` or the `data:`-only render rule in `src/render.ts`. Changes there need a test.
- **Keep output deterministic:** no `Math.random()` or timestamps in rendering paths (use the seeded generator in `src/reel.ts`).
- Add a test in `test/unit.test.ts` for logic changes. Run `npm run typecheck && npm test` before opening a PR.
- Describe *what changed and why*, and say what you verified.

## Commit style
Conventional prefixes are welcome (`fix:`, `feat:`, `docs:`, `chore:`).

## Licensing of contributions
cardset is AGPL-3.0-only. By submitting a pull request you agree that your contribution is licensed under the same terms.
