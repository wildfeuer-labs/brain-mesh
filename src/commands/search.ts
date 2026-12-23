import type { CommandDef } from '../main.js';
import { CliError, ErrorCode, ExitCode } from '../output.js';
import { withMeshHint } from '../relations/gaps.js';
import { searchWorkspace, type SearchData, type SearchHit } from '../search/search.js';
import { findWorkspaceRoot } from '../workspace/find.js';
import { loadWorkspace } from '../workspace/load.js';
import { parseBrainIds } from '../workspace/select.js';

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** On one line, for the text output. */
export const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

function line(h: SearchHit): string {
  const name = h.summary ?? h.title;
  if (h.superseded_by.length === 0) return `${h.path}  ${name}`;
  // A folded summary ends with a line break, which would push the successors onto their own line.
  return `${h.path}  ${flat(name)}  (superseded by ${h.superseded_by.join(', ')})`;
}

function render(d: SearchData): string {
  const lines = d.hits.map(line);
  lines.push(`search: ${d.hits.length} of ${plural(d.total, 'match', 'matches')} in ${plural(d.brains.length, 'brain')}`);
  return lines.join('\n');
}

export const searchCommand: CommandDef = {
  name: 'search',
  description: 'search note titles and summaries first, then full text, across brains',
  configure: (cmd) => {
    cmd.argument('<query...>', 'words to search for; every word must occur');
    cmd.option('--brain <ids>', 'comma-separated brain ids to search (default: all)');
    cmd.option('--limit <n>', 'maximum number of hits', '20');
  },
  run: async (ctx, args, opts) => {
    const root = await findWorkspaceRoot(ctx.cwd);
    if (root === null) {
      throw new CliError(ErrorCode.NoWorkspace, `no mesh.yaml found in ${ctx.cwd} or any parent folder`, ExitCode.Failure);
    }
    const limit = Number(opts.limit);
    if (!Number.isInteger(limit) || limit < 1) throw new CliError(ErrorCode.Usage, '--limit must be a positive whole number', ExitCode.Usage);
    const brains = parseBrainIds(opts.brain);
    const ws = await loadWorkspace(root, { parseLinks: false });
    const { data, warnings } = withMeshHint(ws, () =>
      searchWorkspace(ws, args.join(' '), brains === undefined ? { limit } : { brains, limit }),
    );
    return { data, text: render(data), warnings: [...warnings, ...ws.warnings] };
  },
};
