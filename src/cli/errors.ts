import { RateLimitError } from '../extract-repo.js';
import { BlockedUrlError } from '../net.js';
import { getErrorMessage, getErrorName } from '../utils.js';

export interface ExplainedError {
  readonly msg: string;
  readonly hint: string | null;
}

export interface ExplainOptions {
  readonly surface?: 'cli' | 'mcp' | undefined;
}

// One place that turns an engine error into { msg, hint }, shared by the CLI and the MCP server.
export function explain(e: unknown, { surface = 'cli' }: ExplainOptions = {}): ExplainedError {
  const message = getErrorMessage(e);
  if (e instanceof RateLimitError) {
    return {
      msg: message,
      hint: 'Quick fix: `export GITHUB_TOKEN=$(gh auth token)` or create a token with no scopes at github.com/settings/tokens.',
    };
  }
  if (e instanceof BlockedUrlError || getErrorName(e) === 'BlockedUrlError') {
    return {
      msg: `Blocked: ${message}`,
      hint:
        surface === 'cli'
          ? 'Private and localhost addresses are refused by default. For your own dev server, add --allow-local.'
          : 'Private and localhost addresses are refused.',
    };
  }
  if (/No \d{4} commit statistics/.test(message)) {
    return {
      msg: message,
      hint: 'Try --year with the year the repo was active, or a repo with at least one commit this year.',
    };
  }
  if (/Repo not found/.test(message)) {
    return { msg: message, hint: 'Check the spelling. Private repos need a GITHUB_TOKEN that can read them.' };
  }
  return { msg: message, hint: null };
}
