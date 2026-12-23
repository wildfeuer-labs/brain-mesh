import { noteType, typesOf } from '../../types/brain-types.js';
import { linkFields } from '../../types/validate.js';
import type { WorkspaceModel } from '../../workspace/load.js';
import { resolveTarget } from '../../workspace/targets.js';
import { finding, type Finding } from '../finding.js';
import { placeOf, wsPath } from '../layout.js';

/** Broken links, links into unmounted brains, and shared → personal links. */
export function linkChecks(ws: WorkspaceModel): Finding[] {
  const out: Finding[] = [];
  for (const b of ws.brains) {
    const types = typesOf(b).types;
    for (const note of b.notes) {
      if (placeOf(note.path).kind === 'ignored') continue;
      const from = wsPath(b.dir, note.path);
      const type = noteType(types, note);
      // `link` fields of the note's type count like links in its text, but have no line.
      const fieldLinks = type !== undefined && note.frontmatter !== null ? linkFields(note.frontmatter, type).map((f): { url: string; line?: number } => ({ url: f.value })) : [];
      for (const link of [...note.links, ...fieldLinks]) {
        const target = resolveTarget(ws, b, from, link.url);
        const base = link.line === undefined ? { brain: b.id, path: from } : { brain: b.id, path: from, line: link.line };
        const broken = (message: string) => out.push(finding('link-broken', { ...base, message }));
        switch (target.kind) {
          case 'none':
          case 'ok':
            break;
          case 'outside':
            broken(target.inWorkspace ? `link ${link.url} points outside brains/` : `link ${link.url} is absolute or leaves the workspace`);
            break;
          case 'to-personal':
            out.push(finding('link-shared-to-personal', { ...base, message: `shared brains may not link into the personal brain: ${link.url}` }));
            break;
          case 'case':
            broken(`link ${link.url} names brain ${target.brain}, but the folder is ${target.actual} (case differs)`);
            break;
          case 'unmounted':
            out.push(finding('link-unmounted', { ...base, message: `link ${link.url} points into ${target.brain}, which is not mounted` }));
            break;
          case 'missing':
            broken(`link target ${link.url} does not exist`);
            break;
        }
      }
    }
  }
  return out;
}
