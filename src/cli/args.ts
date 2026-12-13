import { parseArgs } from 'node:util';
import type { GenerateMode } from '../types.js';
import { getErrorMessage } from '../utils.js';

export const OPTIONS = {
  out: { type: 'string', short: 'o' },
  note: { type: 'string', short: 'n' },
  brand: { type: 'string' },
  'base-url': { type: 'string' },
  year: { type: 'string' },
  seed: { type: 'string' },
  reel: { type: 'boolean' },
  carousel: { type: 'boolean' },
  all: { type: 'boolean' },
  cloud: { type: 'boolean' },
  'no-cloud': { type: 'boolean' },
  'no-open': { type: 'boolean' },
  'no-share': { type: 'boolean' },
  'no-attribution': { type: 'boolean' },
  'allow-local': { type: 'boolean' },
  yes: { type: 'boolean', short: 'y' },
  json: { type: 'boolean' },
  'show-token': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const;

export class UsageError extends Error {
  constructor(m: string) {
    super(m);
    this.name = 'UsageError';
  }
}

export interface ParsedCliGiven {
  readonly mode: GenerateMode | null;
  readonly out: string | undefined;
  readonly note: string | undefined;
  readonly baseUrl: string | undefined;
  readonly reel: boolean | undefined;
  readonly carousel: boolean | undefined;
  readonly cloud: boolean | undefined;
  readonly share: boolean | undefined;
}

export interface ParsedCli {
  readonly input: string | null;
  readonly given: ParsedCliGiven;
  readonly brandFile: string | undefined;
  readonly year: number | undefined;
  readonly seed: string | undefined;
  readonly attribution: boolean;
  readonly allowLocal: boolean;
  readonly noOpen: boolean;
  readonly yes: boolean;
  readonly json: boolean;
  readonly showToken: boolean;
  readonly help: boolean;
  readonly version: boolean;
}

// Returns a plain description of what the user asked for. Which flags were given matters, because the interactive
// flow only asks about what the flags did not already answer.
export function parseCli(argv: readonly string[]): ParsedCli {
  let parsed;
  try {
    parsed = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true });
  } catch (e) {
    throw new UsageError(getErrorMessage(e).split('. To specify')[0]!);
  }
  const { values: v, positionals } = parsed;
  const pos = [...positionals];
  let command: 'pack' | 'wrapped' = 'pack';
  if (pos[0] === 'wrapped' || pos[0] === 'year') {
    pos.shift();
    command = 'wrapped';
  }
  if (pos.length > 1) throw new UsageError(`Unexpected argument: ${pos[1]}`);
  let year: number | undefined;
  if (v.year !== undefined) {
    year = Number(v.year);
    if (!Number.isInteger(year) || year < 2008 || year > new Date().getFullYear() + 1) {
      throw new UsageError(`--year must be a four-digit year, got "${v.year}"`);
    }
  }
  return {
    input: pos[0] ?? null,
    given: {
      mode: v.all ? 'all' : command === 'wrapped' ? 'wrapped' : null,
      out: v.out,
      note: v.note,
      baseUrl: v['base-url'],
      reel: v.all ? true : v.reel,
      carousel: v.all ? true : v.carousel,
      cloud: v['no-cloud'] ? false : v.cloud,
      share: v['no-share'] ? false : undefined,
    },
    brandFile: v.brand,
    year,
    seed: v.seed,
    attribution: !v['no-attribution'],
    allowLocal: Boolean(v['allow-local']),
    noOpen: Boolean(v['no-open']),
    yes: Boolean(v.yes),
    json: Boolean(v.json),
    showToken: Boolean(v['show-token']),
    help: Boolean(v.help),
    version: Boolean(v.version),
  };
}
