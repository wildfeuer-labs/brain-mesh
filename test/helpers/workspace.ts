import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execa } from 'execa';
import { fixture, writeTree } from './fixtures.js';

const GIT_CONFIG = ['-c', 'core.autocrlf=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];

/** Runs git in `cwd` with a fixed identity and no line-ending conversion. */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await execa('git', [...GIT_CONFIG, ...args], { cwd })).stdout;
}

/** Makes `dir` a git repo with everything committed. */
export async function commitAll(dir: string): Promise<void> {
  await git(dir, 'init', '-q');
  await git(dir, 'add', '-A');
  await git(dir, 'commit', '-q', '-m', 'fixture');
}

/** A copy of `workspace-full` whose read mount `brain-handbook` is a clean git repo. */
export async function fullWorkspace(): Promise<string> {
  const root = await fixture('workspace-full');
  await commitAll(join(root, 'brains', 'brain-handbook'));
  return root;
}

export const writeFiles = writeTree;

/** Removes a file or folder given as a posix path relative to `root`. */
export async function removePath(root: string, rel: string): Promise<void> {
  await rm(join(root, ...rel.split('/')), { recursive: true, force: true, maxRetries: 5 });
}

/** A note of `type` with the given frontmatter lines. */
export const note = (type: string, extra = '') => `---\ntype: ${type}\nsummary: A test note\n${extra}updated: 2026-11-21\n---\n# Test\n`;
export const decision = (extra = '') => note('decision', extra);

/** The full workspace with `brains` on `schema` and `files` added. */
export async function schemaWorkspace(files: Record<string, string>, schema = 3, brains = ['brain-team-platform']): Promise<string> {
  const root = await fullWorkspace();
  for (const id of brains) {
    const manifest = join(root, 'brains', id, 'brain.yaml');
    await writeFile(manifest, (await readFile(manifest, 'utf8')).replace('schema: 1', `schema: ${schema}`), 'utf8');
  }
  await writeFiles(root, files);
  return root;
}
