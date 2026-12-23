import { open, readdir, readFile, stat } from 'node:fs/promises';
import { basename, join, posix } from 'node:path';
import { parse } from 'yaml';
import type { z } from 'zod';
import type { Link } from '../brain/links.js';
import { parseNote } from '../brain/note.js';
import { mapLimit } from '../map-limit.js';
import { gitIsDirty } from '../git.js';
import type { Warning } from '../output.js';
import { BrainManifestSchema, type BrainManifest } from '../schemas/brain.js';
import { MeshConfigSchema, type MeshConfig, type Mount } from '../schemas/mesh.js';

export interface NoteModel {
  /** Brain-relative POSIX path. */
  path: string;
  text: string;
  frontmatter: Record<string, unknown> | null;
  frontmatterError: string | null;
  links: Link[];
}

export interface BrainModel {
  /** Folder name under `brains/`. */
  id: string;
  /** `brains/<id>`. */
  dir: string;
  type: 'personal' | 'shared';
  /** The `mesh.yaml` entry; always null for personal and for unlisted folders. */
  mount: Mount | null;
  manifest: BrainManifest | null;
  manifestError: string | null;
  /** Raw `brain.yaml` text; null when missing or unreadable. */
  manifestText: string | null;
  /** Raw root `CODEOWNERS` text; null when missing or unreadable. */
  codeownersText: string | null;
  /** Raw `.github/workflows/brain-mesh.yml` text; null when missing or unreadable. */
  workflowText: string | null;
  /** Brain-relative POSIX paths, sorted; no `.git/**`, no symlinks. */
  files: string[];
  /** `types/*.yaml` (brain-relative path → text), sorted; unreadable files are left out with a warning. */
  typeFiles: Map<string, string>;
  dirs: string[];
  /** Brain-relative symbolic links; never followed, never written through. */
  symlinks: string[];
  /** Every file ending in `.md`. */
  notes: NoteModel[];
  /** Non-markdown files whose first two bytes are `#!`. */
  shebangs: string[];
  /** Read mounts with their own `.git` only; null when not checked. */
  dirty: boolean | null;
}

/** Whether `doctor --fix` may write in the brain: read mounts and unlisted folders belong to someone else's clone (Ruling 7, final review I1). */
export function isWritableBrain(b: BrainModel): boolean {
  return b.mount === null ? b.id === 'personal' : b.mount.mode !== 'read';
}

export interface WorkspaceModel {
  root: string;
  mesh: MeshConfig | null;
  meshError: string | null;
  brains: BrainModel[];
  /** `personal` or mount ids whose `brains/<id>` is absent. */
  missing: string[];
  /** `brains/<x>` folders (not dot, not personal) with no mount. */
  unlisted: string[];
  /** Every file and dir under `brains/`, workspace-relative POSIX, case-exact. */
  paths: ReadonlySet<string>;
  /** Text of `brains/.obsidian/app.json`; null when absent or unreadable. */
  obsidianApp: string | null;
  warnings: Warning[];
}

export interface LoadDeps {
  isDirty(dir: string): Promise<boolean>;
  readText(path: string): Promise<string>;
  /** False skips link extraction (every `NoteModel.links` is empty); for `search`, which needs none. */
  parseLinks: boolean;
}

const defaultDeps: LoadDeps = { isDirty: gitIsDirty, readText: (path) => readFile(path, 'utf8'), parseLinks: true };

const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const READ_CONCURRENCY = 64;

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'invalid';
  return issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message;
}

/** Walks `dir` recursively, skipping `.git` entries and symlinks. Paths are POSIX, relative to `dir`. */
async function walk(dir: string, rel = ''): Promise<{ files: string[]; dirs: string[]; links: string[] }> {
  const files: string[] = [];
  const dirs: string[] = [];
  const links: string[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return { files, dirs, links };
  }
  for (const entry of entries) {
    if (entry.name === '.git') continue;
    const childRel = rel === '' ? entry.name : posix.join(rel, entry.name);
    if (entry.isSymbolicLink()) {
      links.push(childRel);
      continue;
    }
    if (entry.isDirectory()) {
      dirs.push(childRel);
      const sub = await walk(join(dir, entry.name), childRel);
      files.push(...sub.files);
      dirs.push(...sub.dirs);
      links.push(...sub.links);
    } else if (entry.isFile()) {
      files.push(childRel);
    }
  }
  return { files, dirs, links };
}

async function startsWithShebang(path: string): Promise<boolean> {
  try {
    const handle = await open(path, 'r');
    try {
      const buf = Buffer.alloc(2);
      const { bytesRead } = await handle.read(buf, 0, 2, 0);
      return bytesRead === 2 && buf.toString('latin1') === '#!';
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function readManifest(
  brainDir: string,
): Promise<{ manifest: BrainManifest | null; error: string | null; text: string | null }> {
  let text: string;
  try {
    text = await readFile(join(brainDir, 'brain.yaml'), 'utf8');
  } catch {
    return { manifest: null, error: 'brain.yaml is missing', text: null };
  }
  let value: unknown;
  try {
    value = parse(text);
  } catch (err) {
    return { manifest: null, error: err instanceof Error ? err.message.split('\n')[0]! : String(err), text };
  }
  const result = BrainManifestSchema.safeParse(value);
  return result.success
    ? { manifest: result.data, error: null, text }
    : { manifest: null, error: firstIssue(result.error), text };
}

async function readMesh(root: string): Promise<{ mesh: MeshConfig | null; error: string | null }> {
  let value: unknown;
  try {
    value = parse(await readFile(join(root, 'mesh.yaml'), 'utf8'));
  } catch (err) {
    return { mesh: null, error: err instanceof Error ? err.message.split('\n')[0]! : String(err) };
  }
  const result = MeshConfigSchema.safeParse(value);
  return result.success ? { mesh: result.data, error: null } : { mesh: null, error: firstIssue(result.error) };
}

const WORKFLOW_PATH = '.github/workflows/brain-mesh.yml';

/** Loads one brain from `brainDir`; `tree` holds its walk results, brain-relative. Shared by both loaders. */
async function loadBrain(
  brainDir: string,
  id: string,
  mount: Mount | null,
  deps: LoadDeps,
  warnings: Warning[],
  tree: { files: string[]; dirs: string[]; links: string[] },
): Promise<BrainModel> {
  const files = [...tree.files].sort(byString);
  const dirs = [...tree.dirs].sort(byString);
  const symlinks = [...tree.links].sort(byString);
  const { manifest, error: manifestError, text: manifestText } = await readManifest(brainDir);

  const notes: NoteModel[] = [];
  const mdPaths = files.filter((f) => f.endsWith('.md'));
  // Read in parallel (bounded), then handle results in path order so output stays deterministic.
  const texts = await mapLimit(mdPaths, READ_CONCURRENCY, (path) =>
    deps.readText(join(brainDir, ...path.split('/'))).then(
      (text) => ({ ok: true as const, text }),
      (err: unknown) => ({ ok: false as const, reason: err instanceof Error ? err.message.split('\n')[0]! : String(err) }),
    ),
  );
  mdPaths.forEach((path, i) => {
    const r = texts[i]!;
    if (!r.ok) {
      warnings.push({ code: 'W_FILE_UNREADABLE', message: `could not read brains/${id}/${path}: ${r.reason}` });
      return;
    }
    notes.push({ path, text: r.text, ...parseNote(r.text, { links: deps.parseLinks }) });
  });

  const typeFiles = new Map<string, string>();
  const yamlPaths = files.filter((f) => /^types\/[^/]+\.yaml$/.test(f));
  const yamlTexts = await mapLimit(yamlPaths, READ_CONCURRENCY, (path) =>
    deps.readText(join(brainDir, ...path.split('/'))).then(
      (text) => ({ ok: true as const, text }),
      (err: unknown) => ({ ok: false as const, reason: err instanceof Error ? err.message.split('\n')[0]! : String(err) }),
    ),
  );
  yamlPaths.forEach((path, i) => {
    const r = yamlTexts[i]!;
    if (r.ok) typeFiles.set(path, r.text);
    else warnings.push({ code: 'W_FILE_UNREADABLE', message: `could not read brains/${id}/${path}: ${r.reason}` });
  });

  const shebangs: string[] = [];
  for (const path of files.filter((f) => !f.endsWith('.md'))) {
    if (await startsWithShebang(join(brainDir, ...path.split('/')))) shebangs.push(path);
  }

  let codeownersText: string | null = null;
  if (files.includes('CODEOWNERS')) {
    try {
      codeownersText = await deps.readText(join(brainDir, 'CODEOWNERS'));
    } catch (err) {
      const reason = err instanceof Error ? err.message.split('\n')[0]! : String(err);
      warnings.push({ code: 'W_FILE_UNREADABLE', message: `could not read brains/${id}/CODEOWNERS: ${reason}` });
    }
  }

  let workflowText: string | null = null;
  if (files.includes(WORKFLOW_PATH)) {
    try {
      workflowText = await deps.readText(join(brainDir, ...WORKFLOW_PATH.split('/')));
    } catch (err) {
      const reason = err instanceof Error ? err.message.split('\n')[0]! : String(err);
      warnings.push({ code: 'W_FILE_UNREADABLE', message: `could not read brains/${id}/${WORKFLOW_PATH}: ${reason}` });
    }
  }

  let dirty: boolean | null = null;
  if (mount?.mode === 'read') {
    if (!(await exists(join(brainDir, '.git')))) {
      warnings.push({ code: 'W_GIT_STATUS', message: `could not check ${id} for uncommitted changes: brains/${id} has no .git` });
    } else {
      try {
        dirty = await deps.isDirty(brainDir);
      } catch (err) {
        const reason = err instanceof Error ? err.message.split('\n')[0]! : String(err);
        warnings.push({ code: 'W_GIT_STATUS', message: `could not check ${id} for uncommitted changes: ${reason}` });
      }
    }
  }

  return {
    id,
    dir: `brains/${id}`,
    type: manifest?.type ?? (id === 'personal' ? 'personal' : 'shared'),
    mount,
    manifest,
    manifestError,
    manifestText,
    codeownersText,
    workflowText,
    files,
    typeFiles,
    dirs,
    symlinks,
    notes,
    shebangs,
    dirty,
  };
}

/** Loads a read-only model of the workspace at `root` (the folder holding `mesh.yaml`). */
export async function loadWorkspace(root: string, overrides: Partial<LoadDeps> = {}): Promise<WorkspaceModel> {
  const deps: LoadDeps = { ...defaultDeps, ...overrides };
  const { mesh, error: meshError } = await readMesh(root);
  const brainsDir = join(root, 'brains');
  const all = await walk(brainsDir);
  const paths = new Set<string>(
    [...all.files, ...all.dirs].map((p) => posix.join('brains', p)),
  );
  const folders = all.dirs.filter((d) => !d.includes('/') && !d.startsWith('.')).sort(byString);
  const warnings: Warning[] = [];

  const mounts = mesh?.mounts ?? [];
  const mountIds = new Set(mounts.map((m) => m.id).filter((id) => id !== 'personal'));
  let ids: string[];
  const missing: string[] = [];
  let unlisted: string[] = [];
  if (!folders.includes('personal')) missing.push('personal');
  if (meshError !== null) {
    ids = folders.filter((f) => f === 'personal');
  } else {
    for (const id of mountIds) if (!folders.includes(id)) missing.push(id);
    unlisted = folders.filter((f) => f !== 'personal' && !mountIds.has(f));
    ids = folders;
  }

  const brains: BrainModel[] = [];
  for (const id of ids) {
    const prefix = `${id}/`;
    const sub = (list: string[]) => list.filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length));
    const mount = id === 'personal' ? null : (mounts.find((m) => m.id === id) ?? null);
    brains.push(
      await loadBrain(join(brainsDir, id), id, mount, deps, warnings, {
        files: sub(all.files),
        dirs: sub(all.dirs),
        links: sub(all.links),
      }),
    );
  }

  let obsidianApp: string | null = null;
  if (paths.has('brains/.obsidian/app.json')) {
    try {
      obsidianApp = await deps.readText(join(brainsDir, '.obsidian', 'app.json'));
    } catch (err) {
      const reason = err instanceof Error ? err.message.split('\n')[0]! : String(err);
      warnings.push({ code: 'W_FILE_UNREADABLE', message: `could not read brains/.obsidian/app.json: ${reason}` });
    }
  }

  return { root, mesh, meshError, brains, missing: missing.sort(byString), unlisted, paths, obsidianApp, warnings };
}

/** Loads a single brain repo at `dir` with no workspace, placing it at a virtual `brains/<folder name>`. */
export async function loadBrainRepo(dir: string, overrides: Partial<LoadDeps> = {}): Promise<WorkspaceModel> {
  const deps: LoadDeps = { ...defaultDeps, ...overrides };
  const id = basename(dir);
  const tree = await walk(dir);
  const warnings: Warning[] = [];
  const mount: Mount = { id, mode: 'contribute' };
  const brain = await loadBrain(dir, id, mount, deps, warnings, tree);
  const paths = new Set<string>([`brains/${id}`, ...[...tree.files, ...tree.dirs].map((p) => posix.join('brains', id, p))]);
  return {
    root: dir,
    mesh: null,
    meshError: null,
    brains: [brain],
    missing: [],
    unlisted: [],
    paths,
    obsidianApp: null,
    warnings,
  };
}
