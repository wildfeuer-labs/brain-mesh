import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { gitOk } from '../git.js';
import { REGISTRY_VERSION, RegistryEntrySchema, RegistryFileSchema, type RegistryEntry } from '../schemas/registry.js';
import { repoNameFromUrl } from '../workspace/url.js';

export interface RegistryProblem {
  path: string;
  message: string;
}

export type ChangeKind = { kind: 'addition'; id: string } | { kind: 'other' };

const readText = (file: string) => readFile(file, 'utf8').then((t) => t, () => null);

function parseYaml(text: string): { value: unknown } | { error: string } {
  try {
    return { value: parse(text) as unknown };
  } catch (e) {
    return { error: `is not valid YAML: ${String((e as Error).message).split('\n')[0]}` };
  }
}

/** Every file under `dir` as posix paths relative to `dir`; empty when `dir` does not exist. */
async function listFiles(dir: string, rel = ''): Promise<string[]> {
  const items = await readdir(join(dir, rel), { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const item of items) {
    const path = rel === '' ? item.name : `${rel}/${item.name}`;
    if (item.isDirectory()) out.push(...(await listFiles(dir, path)));
    else out.push(path);
  }
  return out.sort();
}

async function checkMarker(dir: string): Promise<RegistryProblem[]> {
  const path = 'registry.yaml';
  const text = await readText(join(dir, path));
  if (text === null) return [{ path, message: 'registry.yaml is missing: a registry has one at its root' }];
  const parsed = parseYaml(text);
  if ('error' in parsed) return [{ path, message: parsed.error }];
  const version = (parsed.value as { version?: unknown } | null)?.version;
  if (typeof version === 'number' && version > REGISTRY_VERSION) {
    return [{ path, message: `version ${version} is newer than this brain-mesh understands (${REGISTRY_VERSION}): a newer brain-mesh is needed` }];
  }
  const ok = RegistryFileSchema.safeParse(parsed.value);
  if (ok.success) return [];
  const issue = ok.error.issues[0]!;
  return [{ path, message: `${issue.path.join('.')} ${issue.message}`.trim() }];
}

async function checkEntry(dir: string, file: string): Promise<{ entry?: RegistryEntry; problems: RegistryProblem[] }> {
  const path = `brains/${file}`;
  const bad = (message: string) => ({ problems: [{ path, message }] });
  const text = await readText(join(dir, 'brains', file));
  if (text === null) return bad('cannot be read');
  const parsed = parseYaml(text);
  if ('error' in parsed) return bad(parsed.error);
  const r = RegistryEntrySchema.safeParse(parsed.value);
  if (!r.success) {
    const issue = r.error.issues[0]!;
    const field = issue.path.join('.');
    return bad(field === '' ? issue.message : `${field}: ${issue.message}`);
  }
  const entry = r.data;
  const problems: RegistryProblem[] = [];
  if (file !== `${entry.id}.yaml`) problems.push({ path, message: 'file name must be the id' });
  if (repoNameFromUrl(entry.url) !== entry.id) problems.push({ path, message: `url must name the repo ${entry.id}` });
  return problems.length > 0 ? { problems } : { entry, problems };
}

/** Checks the registry in `dir`: its marker file and every `brains/<id>.yaml`. Reports problems, never throws on content. */
export async function validateRegistry(dir: string): Promise<{ entries: RegistryEntry[]; problems: RegistryProblem[] }> {
  const problems = await checkMarker(dir);
  const entries: RegistryEntry[] = [];
  for (const rel of await listFiles(join(dir, 'brains'))) {
    if (rel === '.gitkeep') continue; // keeps brains/ in git while no brain is registered
    if (!/^[^/]+\.yaml$/.test(rel)) {
      problems.push({ path: `brains/${rel}`, message: 'only brains/<id>.yaml files belong here' });
      continue;
    }
    const r = await checkEntry(dir, rel);
    problems.push(...r.problems);
    if (r.entry !== undefined) entries.push(r.entry);
  }
  return { entries, problems };
}

/** Whether HEAD differs from `base` by exactly one added `brains/<id>.yaml`. Renames count as a delete plus an add. */
export async function classifyChange(dir: string, base: string): Promise<ChangeKind> {
  const out = await gitOk(dir, ['diff', '--name-status', '--no-renames', `${base}...HEAD`]);
  const lines = out.split('\n').filter((l) => l.trim() !== '');
  const m = lines.length === 1 ? /^A\tbrains\/([^/]+)\.yaml$/.exec(lines[0]!) : null;
  return m === null ? { kind: 'other' } : { kind: 'addition', id: m[1]! };
}
