import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { FieldChange } from '../brain/frontmatter-edit.js';
import { planGenerated } from '../generate/plan.js';
import type { Warning } from '../output.js';
import { planLinkRepairs } from '../relations/repair.js';
import type { WorkspaceModel } from '../workspace/load.js';
import type { CheckCode } from './codes.js';

export interface FixedFile {
  code: CheckCode;
  /** Workspace-relative POSIX path. */
  path: string;
  /** What a link repair changed in the note; absent for a generated file. */
  changes?: FieldChange[];
}

/**
 * Writes `next` to the workspace-relative `path`; a failure is returned as a warning. A create never
 * replaces an existing entry, and nothing is written through a symbolic link. With `expected`, a
 * file whose text is no longer that is left alone.
 */
async function guardedWrite(root: string, path: string, next: string, { create = false, expected }: { create?: boolean; expected?: string }): Promise<Warning | null> {
  const abs = join(root, ...path.split('/'));
  try {
    if (create) {
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, next, { encoding: 'utf8', flag: 'wx' });
    } else {
      if ((await lstat(abs)).isSymbolicLink()) throw new Error('it is a symbolic link');
      if (expected !== undefined && (await readFile(abs, 'utf8')) !== expected) throw new Error('it changed since it was read');
      await writeFile(abs, next, 'utf8');
    }
    return null;
  } catch (err) {
    const reason = err instanceof Error ? err.message.split('\n')[0]! : String(err);
    return { code: 'W_WRITE_FAILED', message: `could not write ${path}: ${reason}` };
  }
}

/**
 * Writes every out-of-date generated file of `brain` (or of all brains). A file that cannot be
 * written becomes a warning and the rest are still written.
 */
export async function fixGenerated(ws: WorkspaceModel, brain: string | undefined): Promise<{ fixed: FixedFile[]; warnings: Warning[] }> {
  const fixed: FixedFile[] = [];
  const warnings: Warning[] = [];
  for (const file of planGenerated(ws, brain).files) {
    if (file.next === file.current) continue;
    const failed = await guardedWrite(ws.root, file.path, file.next, { create: file.current === null });
    if (failed === null) fixed.push({ code: file.code, path: file.path });
    else warnings.push(failed);
  }
  return { fixed, warnings };
}

/**
 * Repairs the moved relation and `link` targets in the notes of `brain` (or of all brains). A note
 * that changed since `ws` was loaded is not written. Only for `doctor --fix`: it edits notes, so
 * nothing that commits for the user may call it.
 */
export async function fixLinks(ws: WorkspaceModel, brain: string | undefined): Promise<{ fixed: FixedFile[]; warnings: Warning[] }> {
  const fixed: FixedFile[] = [];
  const warnings: Warning[] = [];
  for (const note of planLinkRepairs(ws, brain)) {
    const failed = await guardedWrite(ws.root, note.path, note.next, { expected: note.current });
    if (failed === null) fixed.push({ code: 'link-broken', path: note.path, changes: note.changes });
    else warnings.push(failed);
  }
  return { fixed, warnings };
}
