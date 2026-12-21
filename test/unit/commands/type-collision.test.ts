import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { upgradeCommandFor } from '../../../src/commands/upgrade.js';
import { read, run } from '../../helpers/cli.js';
import { isolateGit } from '../../helpers/git-env.js';
import { initWorkspace } from '../../helpers/remotes.js';
import { git } from '../../helpers/workspace.js';

// Schema 2 as a future core could define it: `howto` gains a core field `estimated_time` of kind number.
// The real tables share one list, so no brain can collide with them yet.
vi.mock('../../../src/types/builtin.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/types/builtin.js')>();
  const one = real.BUILTIN_TYPES[1]!;
  const two = one.map((t) => (t.name === 'howto' ? { ...t, fields: { ...t.fields, estimated_time: { kind: 'number' as const, required: false } } } : t));
  return { ...real, BUILTIN_TYPES: { 1: one, 2: two } };
});

const HOWTO = 'fields:\n  estimated_time:\n    kind: string\n';
const MESSAGE = 'types/howto.yaml: estimated_time is now a core field of kind number';
const status = (dir: string) => git(dir, 'status', '--porcelain', '--untracked-files=all');

/** Puts brain `dir` back on schema 1 with a `howto` extension that declares `estimated_time` as a string, in one commit. */
async function schema1WithHowto(dir: string) {
  const manifest = join(dir, 'brain.yaml');
  await writeFile(manifest, (await readFile(manifest, 'utf8')).replace(/^schema: 3$/m, 'schema: 1'), 'utf8');
  await mkdir(join(dir, 'types'), { recursive: true });
  await writeFile(join(dir, 'types', 'howto.yaml'), HOWTO, 'utf8');
}

describe('E_TYPE_COLLISION through the CLI', () => {
  it('brain upgrade refuses and changes nothing', async () => {
    await isolateGit();
    const { root } = await initWorkspace();
    expect((await run(['brain', 'new', 'brain-ideas', '--description', 'Ideas.', '--json'], root)).code).toBe(0);
    const dir = join(root, 'brains', 'brain-ideas');
    await schema1WithHowto(dir);
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-q', '-m', 'Schema 1 with a howto extension');
    const head = (await git(dir, 'rev-parse', 'HEAD')).trim();

    const r = await run(['brain', 'upgrade', 'brain-ideas', '--json'], root);
    expect(r.code).not.toBe(0);
    expect(r.json().error).toEqual({ code: 'E_TYPE_COLLISION', message: MESSAGE });
    expect((await status(dir)).trim()).toBe('');
    expect((await git(dir, 'rev-parse', 'HEAD')).trim()).toBe(head);
    expect(await read(root, 'brains/brain-ideas/brain.yaml')).toMatch(/^schema: 1$/m);
    expect(await read(root, 'brains/brain-ideas/types/howto.yaml')).toBe(HOWTO);
    expect((await run(['brain', 'upgrade', 'brain-ideas', '--dry-run', '--json'], root)).json().error.code).toBe('E_TYPE_COLLISION');
  });

  it('brain upgrade refuses a custom type that declares a relation with another kind', async () => {
    await isolateGit();
    const { root } = await initWorkspace();
    expect((await run(['brain', 'new', 'brain-ideas', '--description', 'Ideas.', '--json'], root)).code).toBe(0);
    const dir = join(root, 'brains', 'brain-ideas');
    const manifest = join(dir, 'brain.yaml');
    await writeFile(manifest, (await readFile(manifest, 'utf8')).replace(/^schema: 3$/m, 'schema: 2'), 'utf8');
    await mkdir(join(dir, 'types'), { recursive: true });
    const runbook = 'description: A runbook.\nfields:\n  depends_on:\n    kind: list\n';
    await writeFile(join(dir, 'types', 'runbook.yaml'), runbook, 'utf8');
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-q', '-m', 'Schema 2 with a runbook type');

    const r = await run(['brain', 'upgrade', 'brain-ideas', '--json'], root);
    expect(r.code).not.toBe(0);
    expect(r.json().error).toEqual({ code: 'E_TYPE_COLLISION', message: 'types/runbook.yaml: depends_on is now a core relation of kind links' });
    expect((await status(dir)).trim()).toBe('');
    expect(await read(root, 'brains/brain-ideas/types/runbook.yaml')).toBe(runbook);
  });

  it('upgrade refuses before it changes anything', async () => {
    await isolateGit();
    const { root, remote } = await initWorkspace();
    await schema1WithHowto(join(root, 'brains', 'personal'));
    await git(root, 'add', '-A');
    await git(root, 'commit', '-q', '-m', 'Personal brain on schema 1 with a howto extension');
    await git(root, 'push', '-q');
    const head = (await git(root, 'rev-parse', 'HEAD')).trim();
    const mesh = await read(root, 'mesh.yaml');

    const r = await run(['upgrade', '--json'], root, [upgradeCommandFor({ version: '9.9.9' })]);
    expect(r.code).not.toBe(0);
    expect(r.json().error).toEqual({ code: 'E_TYPE_COLLISION', message: MESSAGE });
    expect((await git(root, 'rev-parse', 'HEAD')).trim()).toBe(head);
    expect((await git(remote, 'rev-parse', 'main')).trim()).toBe(head);
    expect((await status(root)).trim()).toBe('');
    expect(await read(root, 'mesh.yaml')).toBe(mesh);
    expect(await read(root, 'brains/personal/brain.yaml')).toMatch(/^schema: 1$/m);
  });
});
