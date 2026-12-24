import { lstat, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { brainChanges } from '../contribute/gate.js';
import { fixGenerated } from '../doctor/fix.js';
import { gitOk } from '../git.js';
import { planGenerated } from '../generate/plan.js';
import { CliError, ErrorCode, ExitCode } from '../output.js';
import { replaceFile } from '../replace-file.js';
import { SUPPORTED_SCHEMA } from '../schemas/brain.js';
import { planBrainUpgrade, relationProblemsAfterUpgrade } from '../types/upgrade.js';
import { loadWorkspace, type BrainModel, type NoteModel, type WorkspaceModel } from '../workspace/load.js';
import { parseNote } from './note.js';

const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

type Kind = 'missing' | 'file' | 'dir' | 'link' | 'other';
async function kindOf(abs: string): Promise<Kind> {
  try {
    const s = await lstat(abs);
    return s.isSymbolicLink() ? 'link' : s.isFile() ? 'file' : s.isDirectory() ? 'dir' : 'other';
  } catch (err) {
    // Only a genuinely absent path means 'missing'; permission or IO errors must not silently disable detection.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw err;
  }
}

/** True when `rel` or one of its parent folders under `dir` is a symbolic link (or junction). */
async function throughLink(dir: string, rel: string): Promise<boolean> {
  const parts = rel.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const k = await kindOf(join(dir, ...parts.slice(0, i)));
    if (k === 'link') return true;
    if (k === 'missing') return false;
  }
  return false;
}

/** A copy of the workspace in which `writes` have been applied to brain `id`, without touching disk. */
function withWrites(ws: WorkspaceModel, b: BrainModel, from: number, to: number, writes: Map<string, string | null>): WorkspaceModel {
  const files = new Set(b.files);
  const typeFiles = new Map(b.typeFiles);
  const notes = new Map<string, NoteModel>(b.notes.map((n) => [n.path, n]));
  let manifestText = b.manifestText;
  for (const [path, text] of writes) {
    if (text === null) {
      files.delete(path);
      typeFiles.delete(path);
      notes.delete(path);
      continue;
    }
    files.add(path);
    if (path === 'brain.yaml') manifestText = text;
    if (/^types\/[^/]+\.yaml$/.test(path)) typeFiles.set(path, text);
    if (path.endsWith('.md')) notes.set(path, { path, text, ...parseNote(text) });
  }
  const dirs = new Set(b.dirs);
  if ([...files].some((f) => f.startsWith('types/'))) dirs.add('types');
  const copy: BrainModel = {
    ...b,
    manifest: b.manifest === null || from >= to ? b.manifest : { ...b.manifest, schema: to },
    manifestText,
    files: [...files].sort(byString),
    typeFiles: new Map([...typeFiles].sort(([x], [y]) => byString(x, y))),
    dirs: [...dirs].sort(byString),
    notes: [...notes.values()].sort((x, y) => byString(x.path, y.path)),
  };
  return { ...ws, brains: ws.brains.map((x) => (x === b ? copy : x)) };
}

/**
 * The frontmatter keys of brain `id` that would be invalid on schema `to` (relation keys that are not relative links to
 * .md notes), worded for a message: `<path> (<field>), …`, at most 10, then `and N more`. Null when there are none.
 */
export async function relationProblemsText(root: string, id: string, to: number): Promise<string | null> {
  const b = (await loadWorkspace(root)).brains.find((x) => x.id === id);
  if (b === undefined) return null;
  const all = relationProblemsAfterUpgrade(b, to).map((p) => `${p.path} (${p.field})`);
  if (all.length === 0) return null;
  return all.length > 10 ? `${all.slice(0, 10).join(', ')}, and ${all.length - 10} more` : all.join(', ');
}

/**
 * Upgrades brain `id` to schema `to`: applies the plan of `planBrainUpgrade`, then rewrites the
 * brain's generated files (`AGENTS.md` types block, `links_to`, ...). `files` is every brain-relative
 * path that changed. A dry run (`write: false`) returns the same list and writes nothing. No git, and
 * no check of mount mode or uncommitted changes: callers do those.
 */
export async function upgradeBrainOnDisk(root: string, id: string, to: number = SUPPORTED_SCHEMA, o: { write: boolean }): Promise<{ from: number; to: number; files: string[] }> {
  if (to > SUPPORTED_SCHEMA) throw new CliError(ErrorCode.Usage, `this core supports brain schema up to ${SUPPORTED_SCHEMA}`, ExitCode.Usage);
  const ws = await loadWorkspace(root);
  const b = ws.brains.find((x) => x.id === id);
  if (b === undefined) throw new CliError(ErrorCode.UnknownBrain, `no brain ${id} in this workspace`);
  if (b.manifest === null || b.manifestText === null) throw new CliError(ErrorCode.NotABrain, `brains/${id} has no valid brain.yaml${b.manifestError === null ? '' : `: ${b.manifestError}`}`);
  if (b.manifest.schema > to) throw new CliError(ErrorCode.Usage, `brain ${id} is on schema ${b.manifest.schema}, newer than ${to}`, ExitCode.Usage);

  const plan = planBrainUpgrade(b, to);
  if (!plan.ok) {
    if (plan.parseErrors.length > 0) throw new CliError(ErrorCode.TypeParseError, plan.parseErrors.join('; '));
    throw new CliError(ErrorCode.TypeCollision, plan.collisions.join('; '));
  }
  const { from, writes } = plan;
  if (writes.size === 0) return { from, to, files: [] };
  const prefix = `${b.dir}/`;

  if (!o.write) {
    const changed = new Set(writes.keys());
    for (const f of planGenerated(withWrites(ws, b, from, to, writes), id).files) {
      if (f.next !== f.current) changed.add(f.path.slice(prefix.length));
    }
    return { from, to, files: [...changed].sort(byString) };
  }

  const dir = join(root, ...b.dir.split('/'));
  // Refuse to write through a symbolic link: a malicious shared brain must not be able to
  // redirect an upgrade write outside its clone. Check from the workspace root so a symlinked
  // brains/ or brains/<id>/ folder is caught too.
  for (const path of writes.keys()) {
    if (await throughLink(root, `${b.dir}/${path}`)) {
      throw new CliError(ErrorCode.NotSupported, `brains/${id}/${path} is a symbolic link or inside one; refusing to write through it`);
    }
  }
  for (const [path, text] of writes) {
    const abs = join(dir, ...path.split('/'));
    if (text === null) {
      await rm(abs, { force: true });
    } else if (path === 'brain.yaml' || b.files.includes(path)) {
      await replaceFile(abs, text, path === 'brain.yaml' ? b.manifestText : b.typeFiles.get(path));
    } else {
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, text, { encoding: 'utf8', flag: 'wx' });
    }
  }
  const changed = new Set(writes.keys());
  if (writes.size > 0) {
    const { fixed, warnings } = await fixGenerated(await loadWorkspace(root), id);
    if (warnings.length > 0) throw new CliError(ErrorCode.Internal, warnings.map((w) => w.message).join('; '));
    for (const f of fixed) changed.add(f.path.slice(prefix.length));
  }
  return { from, to, files: [...changed].sort(byString) };
}

/** Puts back `paths` (brain-relative): tracked ones from HEAD, the others deleted. Path-scoped, never reset --hard or clean. Throws `E_GIT` when git refuses. */
export async function undoBrainPaths(dir: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  await gitOk(dir, ['reset', '-q', '--', ...paths]);
  const inHead = new Set((await gitOk(dir, ['ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', ...paths])).split(String.fromCharCode(0)).filter((f) => f !== ''));
  if (inHead.size > 0) await gitOk(dir, ['checkout', 'HEAD', '--', ...inHead]);
  for (const f of paths) if (!inHead.has(f)) await rm(join(dir, ...f.split('/')), { force: true });
}

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err)).trim().split('\n')[0]!.trim();

/**
 * After `brain upgrade` failed in the clone `dir` (whose HEAD was `headBefore` and whose tree was
 * clean): puts back what the upgrade wrote, unless it is already committed, and returns what to
 * add to the error, starting with `; `. Empty when the upgrade had changed nothing.
 */
export async function undoFailedUpgrade(dir: string, id: string, headBefore: string): Promise<string> {
  let touched: string[];
  let head: string;
  try {
    touched = await brainChanges(dir);
    head = await gitOk(dir, ['rev-parse', 'HEAD']);
  } catch (err) {
    return `; brains/${id}/ could not be checked for the upgrade's changes (${reasonOf(err)}): run git status there`;
  }
  if (head !== headBefore) return `; the upgrade is already committed as ${head.slice(0, 7)} in brains/${id}/, so it was kept`;
  if (touched.length === 0) return '';
  try {
    await undoBrainPaths(dir, touched);
  } catch (err) {
    return `; the upgrade could not be undone (${reasonOf(err)}): run git status in brains/${id}/ and put back ${touched.join(', ')}`;
  }
  return '; the upgrade was undone; fix the problem and run brain upgrade again';
}
