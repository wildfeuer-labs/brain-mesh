import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linksToEdit } from '../../../src/generate/links-to.js';
import { brainFiles, sharedManifest } from '../../../src/render/brain.js';
import { doctorCommand } from '../../../src/commands/doctor.js';
import { main } from '../../../src/main.js';
import { run as runCli, testCommands } from '../../helpers/cli.js';
import { tempDir, writeTree } from '../../helpers/fixtures.js';
import { fakeHost } from '../../helpers/host.js';
import { captureIo } from '../../helpers/io.js';
import { decision, fullWorkspace, removePath, schemaWorkspace } from '../../helpers/workspace.js';

const P = 'brains/brain-team-platform';
const H = 'brains/personal';

const run = async (argv: string[], cwd: string) => {
  const io = captureIo();
  const code = await main(argv, io, { cwd, commands: testCommands() });
  return { code, out: io.stdout(), err: io.stderr() };
};
const json = (out: string) => {
  expect(out.trimEnd().includes('\n')).toBe(false);
  return JSON.parse(out);
};
async function appendBrokenLink(root: string, rel: string): Promise<void> {
  const file = join(root, ...rel.split('/'));
  await writeFile(file, (await readFile(file, 'utf8')) + '\n[x](./gone.md)\n', 'utf8');
}

describe('doctor', () => {
  it('clean workspace', async () => {
    const r = await run(['doctor', '--json'], await fullWorkspace());
    expect(r.code).toBe(0);
    const e = json(r.out);
    expect(e).toMatchObject({ ok: true, command: 'doctor', warnings: [] });
    expect(e.data.findings.map((f: { code: string; severity: string; brain: string }) => [f.code, f.severity, f.brain])).toEqual([
      ['brain-upgrade-available', 'info', 'brain-ideas'],
      ['brain-upgrade-available', 'info', 'brain-team-platform'],
    ]);
    expect(e.data.brains).toHaveLength(4);
    expect(e.data.counts).toEqual({ errors: 0, warnings: 0 });
    expect(r.err).toBe('');
  });

  it('errors exit 1', async () => {
    const root = await fullWorkspace();
    await appendBrokenLink(root, `${P}/notes/build-glossary.md`);
    const r = await run(['doctor', '--json'], root);
    expect(r.code).toBe(1);
    const e = json(r.out);
    expect(e.ok).toBe(true);
    expect(e.data.findings.find((f: { code: string }) => f.code === 'link-broken')).toMatchObject({
      code: 'link-broken', severity: 'error', brain: 'brain-team-platform', path: `${P}/notes/build-glossary.md`,
    });
    expect(e.data.counts).toEqual({ errors: 1, warnings: 0 });
  });

  it('warnings only exit 0', async () => {
    const root = await fullWorkspace();
    await removePath(root, 'brains/brain-ideas');
    const r = await run(['doctor', '--json'], root);
    expect(r.code).toBe(0);
    expect(json(r.out).data.counts).toEqual({ errors: 0, warnings: 1 });
  });

  it('filter by brain', async () => {
    const root = await fullWorkspace();
    await appendBrokenLink(root, `${P}/notes/build-glossary.md`);
    await appendBrokenLink(root, `${H}/notes/reading-list.md`);
    const r = await run(['doctor', 'personal', '--json'], root);
    const e = json(r.out);
    expect(e.data.brains).toEqual(['personal']);
    expect(e.data.findings).toHaveLength(1);
    expect(e.data.findings.every((f: { brain: string }) => f.brain === 'personal')).toBe(true);
  });

  it('unknown brain', async () => {
    const r = await run(['doctor', 'nope', '--json'], await fullWorkspace());
    expect(r.code).toBe(2);
    expect(json(r.out)).toMatchObject({ ok: false, command: 'doctor', error: { code: 'E_UNKNOWN_BRAIN' } });
  });

  it('a missing mount can be named', async () => {
    const root = await fullWorkspace();
    await removePath(root, 'brains/brain-ideas');
    const r = await run(['doctor', 'brain-ideas', '--json'], root);
    expect(r.code).toBe(0);
    expect(json(r.out).data.findings.map((f: { code: string }) => f.code)).toEqual(['brain-missing']);
  });

  it('runs from a subfolder', async () => {
    const root = await fullWorkspace();
    const r = await run(['doctor', '--json'], join(root, 'brains', 'personal', 'notes'));
    expect(r.code).toBe(0);
    expect(json(r.out).data.root).toBe(root);
  });

  it('outside a workspace', async () => {
    const r = await run(['doctor', '--json'], await tempDir());
    expect(r.code).toBe(1);
    expect(json(r.out)).toMatchObject({ ok: false, error: { code: 'E_NO_WORKSPACE' } });
    expect(r.err).toBe('');
  });

  it('human output', async () => {
    const root = await fullWorkspace();
    await appendBrokenLink(root, `${P}/notes/build-glossary.md`);
    const r = await run(['doctor'], root);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`${P}/notes/build-glossary.md:`);
    expect(r.out).toContain('  error  link-broken  ');
    expect(r.out.endsWith('doctor: 1 error, 0 warnings in 4 brains\n')).toBe(true);
  });

  it('human output, info findings', async () => {
    const r = await run(['doctor'], await fullWorkspace());
    expect(r.code).toBe(0);
    expect(r.out).toContain(`${P}/brain.yaml  info  brain-upgrade-available  brain brain-team-platform is on schema 1; brain-mesh brain upgrade brain-team-platform moves it to 3\n`);
    expect(r.out.endsWith('doctor: 0 errors, 0 warnings in 4 brains\n')).toBe(true);
  });

  it('human output, clean', async () => {
    const root = await fullWorkspace();
    for (const id of ['brain-ideas', 'brain-team-platform']) {
      const file = join(root, 'brains', id, 'brain.yaml');
      await writeFile(file, (await readFile(file, 'utf8')).replace('schema: 1', 'schema: 3'), 'utf8');
    }
    await run(['doctor', '--fix', '--offline'], root);
    const r = await run(['doctor'], root);
    expect(r.out).toBe('doctor: no problems in 4 brains\n');
  });

  it('upgrade-available is only for contribute mounts', async () => {
    const r = await run(['doctor', '--json'], await fullWorkspace());
    const ids = json(r.out).data.findings.filter((f: { code: string }) => f.code === 'brain-upgrade-available').map((f: { brain: string }) => f.brain);
    expect(ids).not.toContain('brain-handbook');
    expect(ids).not.toContain('personal');
  });

  it('a filtered run still reports mesh.yaml problems', async () => {
    const root = await fullWorkspace();
    await writeFile(join(root, 'mesh.yaml'), 'version: 2\n', 'utf8');
    const r = await run(['doctor', 'personal', '--json'], root);
    expect(r.code).toBe(1);
    expect(json(r.out).data.findings.map((f: { code: string }) => f.code)).toEqual(['mesh-invalid']);
    const other = await run(['doctor', 'brain-team-platform', '--json'], root);
    expect(other.code).toBe(2);
    expect(json(other.out).error.message).toContain('mesh.yaml is invalid');
  });
});

describe('doctor and the host', () => {
  it('doctor --offline and network findings', async () => {
    const root = await fullWorkspace();
    const offline = await runCli(['doctor', '--offline', '--json'], root, [doctorCommand({ host: fakeHost() })]);
    expect(offline.code).toBe(0);
    expect(offline.json().warnings.map((w: { code: string }) => w.code)).toContain('W_NETWORK_SKIPPED');
    const readOnly = fakeHost({ permissions: { 'acme/brain-team-platform': 'read' } });
    const r = await runCli(['doctor', '--json'], root, [doctorCommand({ host: readOnly })]);
    expect(r.code).toBe(1);
    expect(r.json().data.findings.map((f: { code: string }) => f.code)).toEqual(['brain-upgrade-available', 'brain-upgrade-available', 'push-rights-missing']);
    expect(r.json().data.counts).toEqual({ errors: 1, warnings: 0 });
  });
});

describe('doctor --ci', () => {
  const manifest = (id: string) => sharedManifest({ id, name: 'Team X', description: 'Team X notes.', owner: '@acme/x' });
  async function repo(extra: Record<string, string> = {}, folder = 'brain-team-x', id = 'brain-team-x'): Promise<string> {
    const dir = join(await tempDir(), folder);
    await writeTree(dir, { ...Object.fromEntries(brainFiles(manifest(id))), ...extra });
    return dir;
  }
  const ci = (dir: string, extra: string[] = [], commands?: Parameters<typeof runCli>[2]) => runCli(['doctor', '--ci', '--json', ...extra], dir, commands);
  const note = (type: string, extra = '') => `---\ntype: ${type}\nsummary: A test note\n${extra}updated: 2026-11-21\n---\n# Test\n`;
  type F = { code: string; severity: string; path: string | null; line?: number };

  it('a new brain passes', async () => {
    const r = await ci(await repo());
    expect(r.code).toBe(0);
    const d = r.json().data;
    expect(d.brains).toEqual(['brain-team-x']);
    expect(d.findings.filter((f: F) => f.severity !== 'info')).toEqual([]);
    expect(d.counts).toEqual({ errors: 0, warnings: 0 });
  });

  it('data.root is the folder', async () => {
    const dir = await repo();
    expect((await ci(dir)).json().data.root).toBe(dir);
  });

  it('warns that the network checks were skipped', async () => {
    const r = await ci(await repo());
    expect(r.json().warnings).toContainEqual({ code: 'W_NETWORK_SKIPPED', message: 'owner and push-rights checks skipped: --ci' });
  });

  it('a disallowed person key fails', async () => {
    const r = await ci(await repo({ 'notes/jane.md': note('person', 'salary: 3\n') }));
    expect(r.code).toBe(1);
    expect(r.json().data.findings).toContainEqual(expect.objectContaining({ code: 'person-key-not-allowed', path: 'notes/jane.md' }));
  });

  it('reports a moved relation target as fixable', async () => {
    const dir = await repo({
      'notes/old.md': note('decision'),
      'notes/new.md': note('decision', 'supersedes: ./gone/old.md\n'),
    });
    const r = await ci(dir);
    expect(r.json().data.findings).toContainEqual(
      expect.objectContaining({ code: 'link-broken', path: 'notes/new.md', fixable: true, message: 'link target ./gone/old.md does not exist; brain-mesh doctor --fix changes it to old.md' }),
    );
  });

  it('a broken link fails with a repo-relative path', async () => {
    const r = await ci(await repo({ 'notes/a.md': note('note') + '\n[x](./gone.md)\n' }));
    expect(r.code).toBe(1);
    const f = r.json().data.findings.find((x: F) => x.code === 'link-broken');
    expect(f.path).toBe('notes/a.md');
    expect(f.line).toBeGreaterThan(0);
  });

  it('a link into another brain is only a warning', async () => {
    const dir = join(await tempDir(), 'brain-team-x');
    const files = brainFiles(manifest('brain-team-x'));
    const edit = linksToEdit(files.get('brain.yaml')!, ['brain-other']);
    if (!edit.ok) throw new Error('links_to edit failed');
    await writeTree(dir, Object.fromEntries(files.set('brain.yaml', edit.text)));
    await writeTree(dir, { 'sources/a.md': note('source') + '\n[x](../../brain-other/notes/x.md)\n' });
    const r = await ci(dir);
    expect(r.code).toBe(0);
    expect(r.json().data.findings).toContainEqual(expect.objectContaining({ code: 'link-unmounted', severity: 'warning', path: 'sources/a.md' }));
  });

  it('other files under .github pass', async () => {
    const r = await ci(await repo({ '.github/workflows/other.yml': 'name: other\n', '.github/dependabot.yml': 'version: 2\n' }));
    expect(r.code).toBe(0);
    expect(r.json().data.findings.filter((f: F) => f.severity !== 'info')).toEqual([]);
  });

  it('a hand-edited workflow fails', async () => {
    const r = await ci(await repo({ '.github/workflows/brain-mesh.yml': 'name: edited\n' }));
    expect(r.code).toBe(1);
    expect(r.json().data.findings).toContainEqual(expect.objectContaining({ code: 'ci-workflow-outdated', path: '.github/workflows/brain-mesh.yml' }));
  });

  it('an id that differs from the folder name fails', async () => {
    const r = await ci(await repo({}, 'brain-team-y'));
    expect(r.code).toBe(1);
    expect(r.json().data.findings.map((f: F) => f.code)).toContain('brain-id-mismatch');
  });

  it('the id-mismatch finding has a repo-relative path', async () => {
    const r = await ci(await repo({}, 'brain-team-y'));
    expect(r.json().data.findings).toContainEqual(expect.objectContaining({ code: 'brain-id-mismatch', path: 'brain.yaml' }));
  });

  it('no brain.yaml is E_NOT_A_BRAIN', async () => {
    const dir = await tempDir();
    const r = await ci(dir);
    expect(r.code).toBe(1);
    expect(r.json()).toMatchObject({ ok: false, error: { code: 'E_NOT_A_BRAIN', message: `no brain.yaml in ${dir}; run doctor --ci at the root of a brain repo` } });
  });

  it('rejects a brain argument and --fix', async () => {
    const dir = await repo();
    for (const extra of [['brain-team-x'], ['--fix']]) {
      const r = await ci(dir, extra);
      expect(r.code).toBe(2);
      expect(r.json()).toMatchObject({ ok: false, error: { code: 'E_USAGE', message: '--ci checks the brain in this folder; it takes no brain and no --fix' } });
    }
  });

  it('agrees with a workspace fix about superseded notes', async () => {
    const root = await schemaWorkspace(
      {
        [`${P}/areas/ci/old.md`]: decision(),
        [`${P}/areas/ci/new.md`]: decision('supersedes: old.md\n'),
        [`${P}/areas/ci/elsewhere.md`]: decision(),
        'brains/brain-ideas/notes/successor.md': decision('supersedes: ../../brain-team-platform/areas/ci/elsewhere.md\n'),
      },
      3,
      ['brain-team-platform', 'brain-ideas'],
    );
    expect((await run(['doctor', '--fix'], root)).code).toBe(0);
    const readme = await readFile(join(root, ...P.split('/'), 'areas', 'ci', 'README.md'), 'utf8');
    expect(readme).toContain('(old.md) — A test note — superseded\n');
    expect(readme).toContain('(elsewhere.md) — A test note\n');
    const r = await ci(join(root, ...P.split('/')));
    expect(r.json().data.findings.map((f: F) => f.code)).not.toContain('moc-outdated');
  });

  it('never calls the host', async () => {
    const boom = () => { throw new Error('host called'); };
    const host = new Proxy({}, { get: () => boom }) as unknown as Parameters<typeof doctorCommand>[0]['host'];
    const r = await ci(await repo(), [], [doctorCommand({ host })]);
    expect(r.code).toBe(0);
  });
});
