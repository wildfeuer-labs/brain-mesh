import { posix } from 'node:path';
import { classifyTarget } from '../../brain/links.js';
import type { Link } from '../../brain/links.js';
import { typesOf } from '../../types/brain-types.js';
import { linkFields } from '../../types/validate.js';
import type { WorkspaceModel } from '../../workspace/load.js';
import { finding, type Finding } from '../finding.js';
import { placeOf, wsPath } from '../layout.js';

/**
 * Resolves a decoded link target against the workspace-relative POSIX path of the note.
 * Returns null for absolute targets and for results outside the workspace root.
 */
export function resolveLink(fromPath: string, target: string): string | null {
  if (target.startsWith('/') || target.startsWith('\\') || /^[a-z]:/i.test(target)) return null;
  const resolved = posix.normalize(posix.join(posix.dirname(fromPath), target)).replace(/\/+$/, '');
  if (resolved === '..' || resolved.startsWith('../') || resolved === '.' || resolved === '') return null;
  return resolved;
}

/** Broken links, links into unmounted brains, and shared → personal links. */
export function linkChecks(ws: WorkspaceModel): Finding[] {
  const out: Finding[] = [];
  const brainFolders = new Map<string, string>();
  for (const p of ws.paths) {
    const parts = p.split('/');
    if (parts.length === 2) brainFolders.set(parts[1]!.toLowerCase(), parts[1]!);
  }
  for (const b of ws.brains) {
    const types = typesOf(b).types;
    for (const note of b.notes) {
      if (placeOf(note.path).kind === 'ignored') continue;
      const from = wsPath(b.dir, note.path);
      const type = typeof note.frontmatter?.type === 'string' ? types.get(note.frontmatter.type) : undefined;
      // `link` fields of the note's type count like links in its text, but have no line.
      const fieldLinks = type !== undefined && note.frontmatter !== null ? linkFields(note.frontmatter, type).map((f) => ({ url: f.value })) : [];
      for (const link of [...note.links, ...fieldLinks] as (Link | { url: string; line?: undefined })[]) {
        const target = classifyTarget(link.url);
        if (target.kind !== 'path') continue;
        const base = link.line === undefined ? { brain: b.id, path: from } : { brain: b.id, path: from, line: link.line };
        const resolved = resolveLink(from, target.path);
        if (resolved === null) {
          out.push(finding('link-broken', { ...base, message: `link ${link.url} is absolute or leaves the workspace` }));
          continue;
        }
        const parts = resolved.split('/');
        if (parts[0] !== 'brains' || parts.length < 2) {
          out.push(finding('link-broken', { ...base, message: `link ${link.url} points outside brains/` }));
          continue;
        }
        const targetBrain = parts[1]!;
        if (b.type === 'shared' && targetBrain === 'personal') {
          out.push(finding('link-shared-to-personal', { ...base, message: `shared brains may not link into the personal brain: ${link.url}` }));
          continue;
        }
        if (ws.paths.has(resolved)) continue;
        const actual = brainFolders.get(targetBrain.toLowerCase());
        if (!ws.paths.has(`brains/${targetBrain}`) && actual !== undefined) {
          out.push(finding('link-broken', { ...base, message: `link ${link.url} names brain ${targetBrain}, but the folder is ${actual} (case differs)` }));
        } else if (!ws.paths.has(`brains/${targetBrain}`)) {
          out.push(finding('link-unmounted', { ...base, message: `link ${link.url} points into ${targetBrain}, which is not mounted` }));
        } else {
          out.push(finding('link-broken', { ...base, message: `link target ${link.url} does not exist` }));
        }
      }
    }
  }
  return out;
}
