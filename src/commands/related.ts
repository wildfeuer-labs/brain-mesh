import { posix } from 'node:path';
import type { CommandDef } from '../main.js';
import { CliError, ErrorCode, ExitCode } from '../output.js';
import { BODY_LINK } from '../relations/graph.js';
import { knownRelations, relatedNotes, type RelatedData, type RelatedEntry } from '../relations/related.js';
import { findNote } from '../workspace/find-note.js';
import { findWorkspaceRoot } from '../workspace/find.js';
import { loadWorkspace, type WorkspaceModel } from '../workspace/load.js';
import { parseBrainIds } from '../workspace/select.js';
import { plural } from './search.js';

/** On one line, for the text output. */
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

function line(e: RelatedEntry): string {
  const name = e.unmounted ? '(not mounted)' : flat(e.summary ?? e.title ?? posix.basename(e.path));
  const via = e.hop > 1 ? `  via ${e.via}` : '';
  return `${e.hop} ${e.direction === 'out' ? '→' : '←'} ${e.rel}  ${e.path}  ${name}${via}`;
}

function render(d: RelatedData): string {
  const more = d.more.length === 0 ? [] : [`more after hop ${d.depth} from: ${d.more.join(', ')}`];
  return [`${d.path}  ${flat(d.summary ?? d.title)}`, ...d.related.map(line), ...more, `related: ${plural(d.related.length, 'link')}`].join('\n');
}

/** Runs `fn`; a note or brain that isn't found may be in one that an invalid `mesh.yaml` keeps out. */
function withMeshHint<T>(ws: WorkspaceModel, fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    const notFound = err instanceof CliError && (err.code === ErrorCode.NoteNotFound || err.code === ErrorCode.UnknownBrain);
    if (!notFound || ws.meshError === null) throw err;
    throw new CliError(err.code, `${err.message}; mesh.yaml is invalid, so only the personal brain is loaded`, err.exitCode);
  }
}

export const relatedCommand: CommandDef = {
  name: 'related',
  description: 'list what a note relates to, what points at it, and its links',
  configure: (cmd) => {
    cmd.argument('<note-path>', 'the note, from the current folder or the workspace root');
    cmd.option('--rel <name>', 'only this relation; link for links in the text');
    cmd.option('--depth <n>', 'how many hops to follow, 1 to 3', '1');
    cmd.option('--brain <ids>', 'comma-separated brain ids to follow (default: all)');
  },
  run: async (ctx, args, opts) => {
    const root = await findWorkspaceRoot(ctx.cwd);
    if (root === null) {
      throw new CliError(ErrorCode.NoWorkspace, `no mesh.yaml found in ${ctx.cwd} or any parent folder`, ExitCode.Failure);
    }
    const depth = Number(opts.depth);
    if (![1, 2, 3].includes(depth)) throw new CliError(ErrorCode.Usage, '--depth must be 1, 2 or 3', ExitCode.Usage);
    const brains = parseBrainIds(opts.brain);
    const rel = typeof opts.rel === 'string' ? opts.rel : undefined;
    // Without body links in the answer, reading them is wasted work.
    const ws = await loadWorkspace(root, { parseLinks: rel === undefined || rel === BODY_LINK });
    if (rel !== undefined) {
      const known = knownRelations(ws);
      if (!known.includes(rel)) throw new CliError(ErrorCode.Usage, `unknown relation: ${rel}; known: ${known.join(', ')}`, ExitCode.Usage);
    }
    const { data, warnings } = withMeshHint(ws, () =>
      relatedNotes(ws, findNote(ws, ctx.cwd, args[0]!), {
        depth,
        ...(rel === undefined ? {} : { rel }),
        ...(brains === undefined ? {} : { brains }),
      }),
    );
    return { data, text: render(data), warnings: [...warnings, ...ws.warnings] };
  },
};
