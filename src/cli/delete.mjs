import path from 'node:path';
import { parseArgs } from 'node:util';
import pc from 'picocolors';
import * as p from '@clack/prompts';
import { parseTarget, findToken, deleteRemote, markDeletedLocally, listCreations, LOST_TOKEN_HELP, CloudError } from '../cloud.mjs';

export const DELETE_HELP = `cardset delete: remove an online copy of a creation

Usage
  cardset delete <link-or-id> [--token <t>] [--yes] [--json]
  cardset delete --list

  <link-or-id>   the creation link (https://opendx.kusaldarshana.com/cardset/creations/<id>) or its 12-character id
  --token <t>    the delete token (default: CARDSET_DELETE_TOKEN, then the saved one)
  -y, --yes      do not ask for confirmation (required when there is no terminal)
  --list         show the creations this computer knows about (no network call)
  -o, --out <d>  also look for the token in <d>/cardset.json
  --json         machine-readable result

The delete token is saved when you upload: in the output folder's cardset.json and in
~/.config/cardset/creations.json (owner-only). It is never printed.`;

const OPTS = { token: { type: 'string' }, yes: { type: 'boolean', short: 'y' }, json: { type: 'boolean' }, list: { type: 'boolean' }, out: { type: 'string', short: 'o' }, help: { type: 'boolean', short: 'h' } };

// Returns the process exit code: 0 done (or already gone), 1 failed, 2 bad usage.
export async function runDelete(argv, { tty = !!(process.stdout.isTTY && process.stdin.isTTY), out = console.log, err = console.error, fetchImpl } = {}) {
  let v, pos;
  try { ({ values: v, positionals: pos } = parseArgs({ args: argv, options: OPTS, allowPositionals: true, strict: true })); }
  catch (e) { err(`${pc.red('✖')} ${e.message.split('. To specify')[0]}\n  Run ${pc.cyan('cardset delete --help')}.`); return 2; }
  if (v.help) { out(DELETE_HELP); return 0; }
  const fail = (msg, hint, code = 1, extra = {}) => {
    if (v.json) out(JSON.stringify({ ok: false, error: msg, ...extra }));
    else { err(`${pc.red('✖')} ${msg}`); if (hint) err(`  ${hint}`); }
    return code;
  };

  if (v.list) {
    const rows = await listCreations();
    if (v.json) out(JSON.stringify({ ok: true, creations: rows }, null, 2));
    else if (!rows.length) out('No creations saved on this computer.');
    else for (const r of rows) out(`${r.id}  ${r.createdAt}  ${r.url}${r.source ? '  ' + r.source : ''}`);
    return 0;
  }
  if (pos.length !== 1) return fail('Give the creation link or id: cardset delete <link-or-id>', 'cardset delete --list shows the ones saved on this computer.', 2);

  let id;
  try { id = parseTarget(pos[0]); } catch (e) { return fail(e.message, null, 2); }
  const dirs = [process.cwd(), ...(v.out ? [path.resolve(v.out)] : [])];
  let found;
  try { found = await findToken(id, { token: v.token, dirs }); } catch (e) { return fail(e.message, null, 2); }
  if (!found) return fail(`No delete token for ${id} on this computer.`, `Pass --token, set CARDSET_DELETE_TOKEN, or run from the folder that holds its cardset.json. ${LOST_TOKEN_HELP(id)}`, 1, { id });

  if (!v.yes) {
    if (!tty || v.json) return fail('Refusing to delete without confirmation in a non-interactive run.', 'Add --yes to confirm.', 2);
    const ok = await p.confirm({ message: `Permanently delete ${id} from opendx.kusaldarshana.com? Its link will stop working.`, initialValue: false });
    if (p.isCancel(ok) || !ok) { out('Cancelled. Nothing was deleted.'); return 0; }
  }

  const r = await deleteRemote(id, found.token, { fetchImpl });
  if (r.outcome === 'deleted' || r.outcome === 'gone') {
    await markDeletedLocally(id, dirs);
    if (v.json) out(JSON.stringify({ ok: true, id, outcome: r.outcome, message: r.message }));
    else out(`${pc.green('✔')} ${r.message}`);
    return 0;
  }
  return fail(r.message, r.hint, 1, { id, status: r.status });
}
