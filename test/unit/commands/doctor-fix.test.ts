import { mkdir, readdir, readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { read, run, write } from '../../helpers/cli.js';
import type { CheckCode } from '../../../src/doctor/codes.js';
import { fixGenerated, fixLinks } from '../../../src/doctor/fix.js';
import { GENERATED_CODES } from '../../../src/generate/plan.js';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { decision, fullWorkspace, note, removePath, schemaWorkspace, writeFiles } from '../../helpers/workspace.js';

/** Runs between the command's load and the link repair, to change a note meanwhile. */
const beforeLinkFix = vi.hoisted(() => ({ run: null as null | (() => Promise<void>) }));
vi.mock('../../../src/doctor/fix.js', async (original) => {
  const real = await original<typeof import('../../../src/doctor/fix.js')>();
  return {
    ...real,
    fixLinks: async (...args: Parameters<typeof real.fixLinks>) => {
      await beforeLinkFix.run?.();
      return real.fixLinks(...args);
    },
  };
});

const P = 'brains/brain-team-platform';
const H = 'brains/personal';

describe('doctor --fix: links_to', () => {
  it('reports links-to-outdated', async () => {
    const root = await fullWorkspace();
    await write(root, `${H}/notes/reading-list.md`, (await read(root, `${H}/notes/reading-list.md`)) + '\n[x](../../brain-handbook/index.md)\n');
    const r = await run(['doctor', '--json'], root);
    expect(r.code).toBe(1);
    expect(r.json().data.findings).toContainEqual(
      expect.objectContaining({ code: 'links-to-outdated', path: `${H}/brain.yaml`, fixable: true }),
    );
  });

  it('--fix writes it and exits 0', async () => {
    const root = await fullWorkspace();
    await write(root, `${H}/notes/reading-list.md`, (await read(root, `${H}/notes/reading-list.md`)) + '\n[x](../../brain-handbook/index.md)\n');
    const r = await run(['doctor', '--fix', '--json'], root);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.fixed).toEqual([{ code: 'links-to-outdated', path: `${H}/brain.yaml` }]);
    expect(parse(await read(root, `${H}/brain.yaml`)).links_to).toEqual(['brain-handbook', 'brain-team-platform']);
  });

  it('repairs a links_to conflict', async () => {
    const root = await fullWorkspace();
    const text = await read(root, `${P}/brain.yaml`);
    const conflicted = text.replace(/^links_to:.*$/m, '<<<<<<< HEAD\nlinks_to: [brain-handbook]\n=======\nlinks_to: [brain-other]\n>>>>>>> pr');
    expect(conflicted).not.toBe(text);
    await write(root, `${P}/brain.yaml`, conflicted);
    expect((await run(['doctor', '--json'], root)).json().data.findings.map((f: { code: string }) => f.code)).toContain('manifest-invalid');
    const r = await run(['doctor', '--fix', '--json'], root);
    expect(r.code, r.out).toBe(0);
    expect(await read(root, `${P}/brain.yaml`)).not.toContain('<<<<<<<');
    expect(parse(await read(root, `${P}/brain.yaml`)).links_to).toEqual(['brain-handbook']);
  });

  it('an unsafe links_to edit is reported and not written', async () => {
    const root = await fullWorkspace();
    const text = (await read(root, `${P}/brain.yaml`)).replace(/^links_to:/m, '"links_to":');
    expect(text).toContain('"links_to":');
    await write(root, `${P}/brain.yaml`, text);
    await write(root, `${P}/notes/build-glossary.md`, (await read(root, `${P}/notes/build-glossary.md`)) + '\n[x](../../brain-sre/x.md)\n');
    const r = await run(['doctor', '--fix', '--json'], root);
    expect(await read(root, `${P}/brain.yaml`)).toBe(text);
    expect(r.json().data.findings).toContainEqual(
      expect.objectContaining({
        code: 'generated-block-invalid',
        path: `${P}/brain.yaml`,
        message: 'links_to could not be updated without changing other content; set it by hand to [brain-handbook, brain-sre]',
      }),
    );
  });

  it('fixed is empty without --fix', async () =>
    expect((await run(['doctor', '--json'], await fullWorkspace())).json().data.fixed).toEqual([]));

  it('human output lists fixed files', async () => {
    const root = await fullWorkspace();
    await write(root, `${H}/notes/reading-list.md`, (await read(root, `${H}/notes/reading-list.md`)) + '\n[x](../../brain-handbook/index.md)\n');
    const r = await run(['doctor', '--fix'], root);
    expect(r.out.startsWith(`fixed ${H}/brain.yaml (links-to-outdated)\n`)).toBe(true);
  });
});

const NOTE = (extra = '') => `---\ntype: note\nsummary: A test note\n${extra}updated: 2026-11-21\n---\n# Test\n`;
const HUNK = (ours: string, theirs: string) => `<<<<<<< HEAD\n${ours}=======\n${theirs}>>>>>>> pr\n`;

async function snapshot(root: string, dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const e of await readdir(join(root, dir), { recursive: true, withFileTypes: true })) {
    if (!e.isFile() || e.parentPath.includes('.git')) continue;
    const abs = join(e.parentPath, e.name);
    out.set(abs, await readFile(abs, 'utf8'));
  }
  return out;
}

describe('doctor --fix: a links_to conflict heals in one run', () => {
  const RUNBOOK = { [`${P}/types/runbook.yaml`]: 'description: How to run a service.\nfields:\n  service: { kind: string }\n', [`${P}/notes/run-it.md`]: note('runbook') };

  /** Fixes the workspace, puts a conflict into `links_to`, fixes that, and expects the files from before. */
  async function healed(files: Record<string, string>, schema: number): Promise<{ manifest: string; agents: string }> {
    const root = await schemaWorkspace({ ...RUNBOOK, ...files }, schema);
    await run(['doctor', '--fix'], root);
    const manifest = await read(root, `${P}/brain.yaml`);
    const agents = await read(root, `${P}/AGENTS.md`);
    const conflicted = manifest.replace(/^links_to:.*\n/m, HUNK('links_to: [brain-handbook]\n', 'links_to: [brain-other]\n'));
    expect(conflicted).not.toBe(manifest);
    await write(root, `${P}/brain.yaml`, conflicted);

    const first = await run(['doctor', '--fix', '--json'], root);
    expect(await read(root, `${P}/brain.yaml`)).toBe(manifest);
    expect(await read(root, `${P}/AGENTS.md`)).toBe(agents);
    expect(first.json().data.fixed).toEqual([{ code: 'links-to-outdated', path: `${P}/brain.yaml` }]);
    expect((await run(['doctor', '--fix', '--json'], root)).json().data.fixed).toEqual([]);
    return { manifest, agents };
  }

  it('links_to keeps a brain linked only through a relation', async () => {
    const { manifest } = await healed({ [`${P}/notes/pasta.md`]: decision('depends_on: ../../brain-ideas/notes/first-idea.md\n') }, 3);
    expect(parse(manifest).links_to).toEqual(['brain-handbook', 'brain-ideas']);
  });

  it.each([2, 3])('schema %i: AGENTS.md keeps the custom types', async (schema) => {
    expect((await healed({}, schema)).agents).toContain('### runbook\n');
  });

  it.each([2, 3])('schema %i: a forbidden link to the personal brain stays out of links_to', async (schema) => {
    const { manifest } = await healed({ [`${P}/notes/pasta.md`]: `${decision()}\n[x](../../personal/notes/reading-list.md)\n` }, schema);
    expect(parse(manifest).links_to).toEqual(['brain-handbook']);
  });
});

describe('doctor --fix: conflicts and write boundaries', () => {
  it('fix is idempotent', async () => {
    const root = await fullWorkspace();
    await writeFiles(root, { [`${P}/notes/new-note.md`]: NOTE('maps: [ci-performance]\n') });
    const first = await run(['doctor', '--fix', '--json'], root);
    expect(first.code, first.out).toBe(0);
    expect(first.json().data.fixed.length).toBeGreaterThan(0);
    const second = await run(['doctor', '--fix', '--json'], root);
    expect(second.code, second.out).toBe(0);
    expect(second.json().data.fixed).toEqual([]);
  });

  it('heals two PRs adding entries', async () => {
    const root = await fullWorkspace();
    const rel = `${P}/notes/README.md`;
    const glossary = '- [Build glossary](build-glossary.md) — We use one glossary for build terms\n';
    const extra = '- [Extra](extra.md) — A test note\n';
    const text = await read(root, rel);
    expect(text).toContain(glossary);
    await write(root, rel, text.replace(glossary, HUNK(glossary, extra)));
    await writeFiles(root, { [`${P}/notes/extra.md`]: NOTE() });
    const r = await run(['doctor', '--fix', '--json'], root);
    expect(r.code, r.out).toBe(0);
    const after = await read(root, rel);
    expect(after).not.toContain('<<<<<<<');
    expect(after).toContain(`<!-- brain-mesh:index -->\n${glossary}${extra}<!-- /brain-mesh:index -->\n`);
  });

  it('a conflict in curated text is left alone', async () => {
    const root = await fullWorkspace();
    const rel = `${P}/areas/ci/README.md`;
    const curated = '- [Runner cache strategy](runner-cache-strategy.md)\n';
    const hunk = HUNK(curated, '- [Runner caches](runner-cache-strategy.md)\n');
    await write(root, rel, (await read(root, rel)).replace(`# CI\n\n${curated}`, `# CI\n\n${hunk}`));
    await writeFiles(root, { [`${P}/areas/ci/new-thing.md`]: NOTE() });
    const r = await run(['doctor', '--fix', '--json'], root);
    expect(r.code).toBe(1);
    expect(r.json().data.findings).toContainEqual(expect.objectContaining({ code: 'conflict-markers', path: rel }));
    const after = await read(root, rel);
    expect(after).toContain(`# CI\n\n${hunk}`);
    expect(after).toContain('<!-- brain-mesh:index -->\n- [New thing](new-thing.md) — A test note\n');
  });

  it('never writes into a read mount', async () => {
    const root = await fullWorkspace();
    await writeFiles(root, { 'brains/brain-handbook/areas/engineering/new-rule.md': NOTE() });
    const before = await snapshot(root, 'brains/brain-handbook');
    const r = await run(['doctor', '--fix', '--json'], root);
    expect(await snapshot(root, 'brains/brain-handbook')).toEqual(before);
    const generated = r.json().data.findings.filter((f: { code: CheckCode; brain: string }) => GENERATED_CODES.has(f.code) && f.brain === 'brain-handbook');
    expect(generated).toEqual([]);
  });

  it('--fix with a brain writes only that brain', async () => {
    const root = await fullWorkspace();
    await write(root, `${H}/notes/reading-list.md`, (await read(root, `${H}/notes/reading-list.md`)) + '\n[x](../../brain-handbook/index.md)\n');
    await writeFiles(root, { [`${P}/notes/new-note.md`]: NOTE() });
    const platformReadme = await read(root, `${P}/notes/README.md`);
    const r = await run(['doctor', 'personal', '--fix', '--json'], root);
    const fixed = r.json().data.fixed as { path: string }[];
    expect(fixed.length).toBeGreaterThan(0);
    expect(fixed.every((f) => f.path.startsWith(`${H}/`))).toBe(true);
    expect(await read(root, `${P}/notes/README.md`)).toBe(platformReadme);
  });

  it('the fixture is fully generated', async () => {
    const r = await run(['doctor', '--json'], await fullWorkspace());
    expect(r.json().data.findings.filter((f: { severity: string }) => f.severity !== 'info')).toEqual([]);
    expect(r.code).toBe(0);
  });
});

describe('doctor --fix: final-review fixes', () => {
  it('a case-variant file is never overwritten', async () => {
    const root = await fullWorkspace();
    const I = 'brains/brain-ideas';
    await removePath(root, `${I}/notes/README.md`);
    await removePath(root, `${I}/AGENTS.md`);
    await writeFiles(root, { [`${I}/notes/readme.md`]: 'Curated intro I care about.\n', [`${I}/agents.md`]: 'Curated agent rules.\n' });
    const first = await run(['doctor', '--fix', '--json'], root);
    expect(first.json().data.findings).toContainEqual(expect.objectContaining({ code: 'generated-path-taken', path: `${I}/notes/README.md` }));
    expect(first.json().data.findings).toContainEqual(expect.objectContaining({ code: 'generated-path-taken', path: `${I}/AGENTS.md` }));
    expect(await read(root, `${I}/notes/readme.md`)).toBe('Curated intro I care about.\n');
    expect(await read(root, `${I}/agents.md`)).toBe('Curated agent rules.\n');
    const second = await run(['doctor', '--fix', '--json'], root);
    expect(second.json().data.fixed).toEqual([]);
  });

  it('never writes through a symlink', async (ctx) => {
    const root = await fullWorkspace();
    const I = 'brains/brain-ideas';
    await removePath(root, `${I}/CLAUDE.md`);
    try {
      await symlink('AGENTS.md', join(root, 'brains', 'brain-ideas', 'CLAUDE.md'));
    } catch {
      ctx.skip();
    }
    const agents = await read(root, `${I}/AGENTS.md`);
    const r = await run(['doctor', '--fix', '--json'], root);
    expect(await read(root, `${I}/AGENTS.md`)).toBe(agents);
    expect(r.json().data.findings).toContainEqual(expect.objectContaining({ code: 'generated-path-taken', path: `${I}/CLAUDE.md` }));
  });

  it('never writes into an unlisted brain folder', async () => {
    const root = await fullWorkspace();
    const S = 'brains/brain-sre';
    await writeFiles(root, { [`${S}/brain.yaml`]: 'id: brain-sre\nname: SRE\ntype: shared\ndescription: SRE.\nschema: 1\nowner: "@acme/sre"\npolicies:\n  people: accountability\n' });
    const before = await snapshot(root, S);
    const r = await run(['doctor', '--fix', '--json'], root);
    const codes = r.json().data.findings.map((f: { code: string }) => f.code);
    expect(codes).toContain('brain-unlisted');
    expect(codes).not.toContain('manifest-invalid');
    expect(await snapshot(root, S)).toEqual(before);
  });

  it('a failed write is a warning and the rest is still fixed', async () => {
    const root = await fullWorkspace();
    await removePath(root, 'brains/brain-ideas/index.md');
    await mkdir(join(root, 'brains', 'brain-ideas', 'index.md'));
    await removePath(root, `${H}/index.md`);
    const r = await run(['doctor', '--fix', '--json'], root);
    const json = r.json();
    expect(json.ok, r.out).toBe(true);
    expect(json.warnings).toContainEqual(expect.objectContaining({ code: 'W_WRITE_FAILED' }));
    expect(json.data.fixed).toContainEqual({ code: 'moc-outdated', path: `${H}/index.md` });
  });
});

describe('doctor --fix: moved relation targets', () => {
  const SRC = `${P}/areas/ci/new.md`;
  const MOVED = `${P}/notes/old.md`;
  const decision = (extra = '', body = '') => `---\ntype: decision\nsummary: A test note\n${extra}updated: 2026-11-21\n---\n# Test\n${body}`;
  type F = { code: string; path: string; line?: number; fixable: boolean; message: string };

  /** The full workspace with the platform brain on schema 3 and `files` added. */
  async function workspace(files: Record<string, string>): Promise<string> {
    const root = await fullWorkspace();
    await write(root, `${P}/brain.yaml`, (await read(root, `${P}/brain.yaml`)).replace('schema: 1', 'schema: 3'));
    await writeFiles(root, files);
    return root;
  }
  const moved = () => workspace({ [MOVED]: decision(), [SRC]: decision('supersedes: [old.md]\n') });
  const broken = (findings: F[]) => findings.filter((f) => f.code === 'link-broken');

  it('reports a moved target as fixable', async () => {
    const r = await run(['doctor', '--json'], await moved());
    expect(r.code).toBe(1);
    expect(broken(r.json().data.findings)).toEqual([
      expect.objectContaining({ path: SRC, fixable: true, message: 'link target old.md does not exist; brain-mesh doctor --fix changes it to ../../notes/old.md' }),
    ]);
  });

  it('--fix repairs it', async () => {
    const root = await moved();
    const first = await run(['doctor', '--fix', '--json'], root);
    expect(first.code, first.out).toBe(0);
    // The repair comes before the generated files.
    expect(first.json().data.fixed[0]).toEqual({ code: 'link-broken', path: SRC, changes: [{ field: 'supersedes', from: 'old.md', to: '../../notes/old.md' }] });
    expect(await read(root, SRC)).toBe(decision('supersedes: [../../notes/old.md]\n'));
    const second = await run(['doctor', '--fix', '--json'], root);
    expect(second.code, second.out).toBe(0);
    expect(second.json().data.fixed).toEqual([]);
  });

  it('human output names the old and new value of every change', async () => {
    const root = await workspace({ [MOVED]: decision(), [SRC]: decision('supersedes: [old.md]\npart_of: old.md#why\n') });
    const r = await run(['doctor', '--fix'], root);
    expect(r.out.split('\n')[0]).toBe(
      `fixed ${SRC} (link-broken): supersedes old.md → ../../notes/old.md, part_of old.md#why → ../../notes/old.md#why`,
    );
  });

  it.each([
    ['with the target still in the other brain stays an error', true],
    ['is repaired when no other brain has the target', false],
  ])('a relation of a copied note %s', async (_name, inPersonal) => {
    const copy = `${P}/notes/x.md`;
    const text = decision('depends_on: [setup.md]\n');
    const root = await workspace({
      [`${H}/notes/x.md`]: NOTE(),
      ...(inPersonal ? { [`${H}/notes/setup.md`]: decision() } : {}),
      [copy]: text,
      [`${P}/areas/ci/setup.md`]: decision(),
    });
    const r = await run(['doctor', 'brain-team-platform', '--fix', '--json'], root);
    expect(r.code, r.out).toBe(inPersonal ? 1 : 0);
    expect(broken(r.json().data.findings)).toEqual(
      inPersonal ? [expect.objectContaining({ path: copy, fixable: false, message: 'link target setup.md does not exist' })] : [],
    );
    expect(await read(root, copy)).toBe(inPersonal ? text : decision('depends_on: [../areas/ci/setup.md]\n'));
  });

  it('an ambiguous target stays an error', async () => {
    const root = await workspace({ [MOVED]: decision(), [`${P}/areas/people/old.md`]: decision(), [SRC]: decision('supersedes: [old.md]\n') });
    const r = await run(['doctor', '--fix', '--json'], root);
    expect(r.code).toBe(1);
    expect(broken(r.json().data.findings)).toEqual([expect.objectContaining({ path: SRC, fixable: false, message: 'link target old.md does not exist' })]);
    expect(await read(root, SRC)).toBe(decision('supersedes: [old.md]\n'));
  });

  it('a body link stays broken', async () => {
    const body = '\n[x](old.md)\n';
    const root = await workspace({ [MOVED]: decision(), [SRC]: decision('supersedes: [old.md]\n', body) });
    const r = await run(['doctor', '--fix', '--json'], root);
    expect(r.code).toBe(1);
    expect(await read(root, SRC)).toBe(decision('supersedes: [../../notes/old.md]\n', body));
    expect(broken(r.json().data.findings)).toEqual([expect.objectContaining({ path: SRC, line: 9, fixable: false })]);
  });

  it('repair comes before links_to', async () => {
    const root = await workspace({
      'brains/brain-ideas/notes/old.md': decision(),
      [SRC]: decision('applies_to: ../../../brain-ideas/maps/old.md\n'),
    });
    const r = await run(['doctor', '--fix', '--json'], root);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.findings.filter((f: { severity: string }) => f.severity !== 'info')).toEqual([]);
    expect(parse(await read(root, `${P}/brain.yaml`)).links_to).toContain('brain-ideas');
  });

  it("doctor <brain> --fix doesn't repair a note in another brain", async () => {
    const root = await moved();
    const r = await run(['doctor', 'personal', '--fix', '--json'], root);
    expect(r.json().data.fixed.map((f: { code: string }) => f.code)).not.toContain('link-broken');
    expect(await read(root, SRC)).toBe(decision('supersedes: [old.md]\n'));
  });

  it("commit and brain upgrade don't repair: fixGenerated leaves the note alone", async () => {
    const root = await moved();
    await fixGenerated(await loadWorkspace(root), undefined);
    expect(await read(root, SRC)).toBe(decision('supersedes: [old.md]\n'));
  });

  it('a note changed since it was read is not overwritten, and the rest is still repaired', async () => {
    const other = `${P}/areas/ci/other.md`;
    const root = await workspace({ [MOVED]: decision(), [SRC]: decision('supersedes: [old.md]\n'), [other]: decision('supersedes: [old.md]\n') });
    const ws = await loadWorkspace(root);
    const edited = decision('supersedes: [old.md]\n', 'Written meanwhile.\n');
    await write(root, SRC, edited);
    expect(await fixLinks(ws, undefined)).toEqual({
      fixed: [{ code: 'link-broken', path: other, changes: [{ field: 'supersedes', from: 'old.md', to: '../../notes/old.md' }] }],
      warnings: [{ code: 'W_WRITE_FAILED', message: `could not write ${SRC}: it changed since it was read` }],
    });
    expect(await read(root, SRC)).toBe(edited);
  });

  it('after a refused repair, the lists come from the note as it now is', async () => {
    const root = await workspace({ [MOVED]: decision(), [SRC]: decision('supersedes: [old.md]\n'), 'brains/brain-ideas/notes/old.md': decision() });
    const edited = decision('supersedes: [old.md]\n', '\n[x](../../../brain-ideas/notes/old.md)\n');
    beforeLinkFix.run = () => write(root, SRC, edited);
    try {
      const r = await run(['doctor', '--fix', '--json'], root);
      expect(r.json().warnings.map((w: { code: string }) => w.code)).toContain('W_WRITE_FAILED');
      expect(await read(root, SRC)).toBe(edited);
      expect(parse(await read(root, `${P}/brain.yaml`)).links_to).toContain('brain-ideas');
    } finally {
      beforeLinkFix.run = null;
    }
  });

  it('a note that became a symbolic link is not written through', async (ctx) => {
    const root = await moved();
    const ws = await loadWorkspace(root);
    const elsewhere = `${P}/areas/ci/elsewhere.txt`;
    await write(root, elsewhere, decision('supersedes: [old.md]\n'));
    await removePath(root, SRC);
    try {
      await symlink('elsewhere.txt', join(root, ...SRC.split('/')));
    } catch {
      ctx.skip();
    }
    expect((await fixLinks(ws, undefined)).warnings).toEqual([{ code: 'W_WRITE_FAILED', message: `could not write ${SRC}: it is a symbolic link` }]);
    expect(await read(root, elsewhere)).toBe(decision('supersedes: [old.md]\n'));
  });
});
