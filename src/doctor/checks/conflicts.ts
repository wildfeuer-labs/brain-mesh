import { conflictHunks } from '../../generate/blocks.js';
import { fencedLines } from '../../generate/fences.js';
import { planGenerated } from '../../generate/plan.js';
import { finding, type Finding } from '../finding.js';
import { placeOf } from '../layout.js';
import type { CheckFn } from '../run.js';

/**
 * Leftover merge-conflict markers in notes (outside ignored places and code fences), `brain.yaml` and `CODEOWNERS`.
 * A finding is fixable when `doctor --fix` would write the file without any marker left.
 */
export const conflictChecks: CheckFn = (ws) => {
  const out: Finding[] = [];
  // The plan is only needed once a conflict is found; most runs find none.
  let healed: Map<string, string> | undefined;
  for (const b of ws.brains) {
    const texts: [string, string | null, boolean][] = [
      ...b.notes.filter((n) => placeOf(n.path).kind !== 'ignored').map((n): [string, string, boolean] => [n.path, n.text, true]),
      ['brain.yaml', b.manifestText, false],
      ['CODEOWNERS', b.codeownersText, false],
    ];
    for (const [rel, text, markdown] of texts) {
      if (text === null) continue;
      const fenced = markdown ? fencedLines(text) : new Set<number>();
      const first = conflictHunks(text).find((h) => !fenced.has(h.start));
      if (first === undefined) continue;
      const path = `${b.dir}/${rel}`;
      healed ??= new Map(planGenerated(ws).files.map((f) => [f.path, f.next]));
      const next = healed.get(path);
      const fixable = next !== undefined && conflictHunks(next).length === 0;
      out.push(
        finding('conflict-markers', {
          brain: b.id,
          path,
          line: first.start + 1,
          message: fixable ? 'unresolved merge-conflict markers in generated content; run brain-mesh doctor --fix' : 'unresolved merge-conflict markers',
          fixable,
        }),
      );
    }
  }
  return out;
};
