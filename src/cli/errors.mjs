import { RateLimitError } from '../extract-repo.mjs';
import { BlockedUrlError } from '../net.mjs';

// One place that turns an engine error into { msg, hint }, shared by the CLI and the MCP server.
export function explain(e, { surface = 'cli' } = {}) {
  if (e instanceof RateLimitError) return { msg: e.message, hint: 'Quick fix: `export GITHUB_TOKEN=$(gh auth token)` or create a token with no scopes at github.com/settings/tokens.' };
  if (e instanceof BlockedUrlError || e.name === 'BlockedUrlError') return { msg: `Blocked: ${e.message}`, hint: surface === 'cli' ? 'Private and localhost addresses are refused by default. For your own dev server, add --allow-local.' : 'Private and localhost addresses are refused.' };
  if (/No \d{4} commit statistics/.test(e.message)) return { msg: e.message, hint: 'Try --year with the year the repo was active, or a repo with at least one commit this year.' };
  if (/Repo not found/.test(e.message)) return { msg: e.message, hint: 'Check the spelling. Private repos need a GITHUB_TOKEN that can read them.' };
  return { msg: e.message, hint: null };
}

