import { conflictHunks } from '../../generate/blocks.js';
import { fencedLines } from '../../generate/fences.js';
import { finding, type Finding } from '../finding.js';
import { placeOf } from '../layout.js';
import type { CheckFn } from '../run.js';

/** Leftover merge-conflict markers in notes (outside ignored places and code fences), `brain.yaml` and `CODEOWNERS`. */
export const conflictChecks: CheckFn = (ws) => {
  const out: Finding[] = [];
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
      out.push(
        finding('conflict-markers', {
          brain: b.id,
          path: `${b.dir}/${rel}`,
          line: first.start + 1,
          message: 'unresolved merge-conflict markers',
        }),
      );
    }
  }
  return out;
};
