import { chmod, cp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { upgradeCommandFor } from '../../../src/commands/upgrade.js';
import { packageCore, type CoreSource } from '../../../src/render/core.js';
import { renderWorkspace } from '../../../src/render/workspace.js';
import { setPin } from '../../../src/workspace/mesh-edit.js';
import { read, run, write } from '../../helpers/cli.js';
import { tempDir } from '../../helpers/fixtures.js';
import { isolateGit } from '../../helpers/git-env.js';
import { initWorkspace } from '../../helpers/remotes.js';
import { git, writeFiles } from '../../helpers/workspace.js';

const OLD_APP = '{\n  "useMarkdownLinks": true,\n  "newLinkFormat": "relative"\n}\n';
const OLD_ASK_LINE = 'An old line only the old core has.';

/** A copy of the package core as an "older" release: `ask` has an extra line and the Obsidian seed lacks `alwaysUpdateLinks`. */
async function oldCore(): Promise<CoreSource> {
  const core = packageCore();
  const dir = await tempDir('bm old core ');
  const old: CoreSource = { skillsDir: join(dir, 'skills'), agentsDir: join(dir, 'agents'), templatesDir: join(dir, 'templates') };
  await cp(core.skillsDir, old.skillsDir, { recursive: true });
  await cp(core.agentsDir, old.agentsDir, { recursive: true });
  await cp(core.templatesDir, old.templatesDir, { recursive: true });
  await write(dir, 'skills/ask/SKILL.md', (await read(dir, 'skills/ask/SKILL.md')) + `${OLD_ASK_LINE}\n`);
  await write(dir, 'templates/workspace/obsidian-app.json', OLD_APP);
  return old;
}

/** A pushed workspace as an older core (`0.1.0` by default) rendered it. */
async function setup(pin = '0.1.0', before?: (root: string) => Promise<void>) {
  await isolateGit();
  const ws = await initWorkspace();
  const { root } = ws;
  await setPin(root, pin);
  await write(root, 'brains/.obsidian/app.json', OLD_APP);
  if (before !== undefined) await before(root);
  const r = await renderWorkspace(root, { core: await oldCore() });
  if (r.warnings.length > 0) throw new Error(JSON.stringify(r.warnings));
  await git(root, 'add', '-A');
  await git(root, 'commit', '-q', '-m', 'old core');
  await git(root, 'push', '-q');
  return ws;
}

const upgrade = (root: string, version = '0.2.0', ...args: string[]) => run(['upgrade', ...args, '--json'], root, [upgradeCommandFor({ version })]);
const head = async (dir: string) => (await git(dir, 'rev-parse', 'HEAD')).trim();
const codes = (r: { json: () => { warnings?: { code: string }[] } }) => (r.json().warnings ?? []).map((w) => w.code);

/** Every file under `root` outside `.git/`, path → base64 content. */
async function snapshot(root: string, rel = ''): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await readdir(join(root, rel), { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const child = rel === '' ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) Object.assign(out, await snapshot(root, child));
    else out[child] = (await readFile(join(root, child))).toString('base64');
  }
  return out;
}

const USER_FILES: Record<string, string> = {
  '.local/team.md': '# Team\n\nOur own rules.\n',
  '.local/skills/mine/SKILL.md': '---\nname: mine\ndescription: My skill. Use when I say so.\n---\n# Mine\n',
  'tools/x.ts': 'export const x = 1;\n',
  'brains/personal/notes/n.md': '---\ntype: note\nsummary: A note of mine.\nupdated: 2026-11-27\n---\n# N\n',
  '.claude/settings.local.json': '{"permissions": {}}\n',
};

describe('upgrade', () => {
  it('upgrades and keeps every user file', async () => {
    const { root, remote } = await setup('0.1.0', (r) => writeFiles(r, USER_FILES));
    const r = await upgrade(root);
    expect(r.code, r.out).toBe(0);
    for (const [p, text] of Object.entries(USER_FILES)) expect(await read(root, p), p).toBe(text);
    expect(await read(root, 'mesh.yaml')).toContain('brain_mesh: 0.2.0');
    const ask = await read(root, '.claude/skills/ask/SKILL.md');
    expect(ask).toContain('npx -y brain-mesh-ai-workspace@0.2.0');
    expect(ask).not.toContain(OLD_ASK_LINE);
    const data = r.json().data;
    expect(data).toMatchObject({ from: '0.1.0', to: '0.2.0', upgraded: true, dryRun: false, pushed: true });
    expect(data.commit).toBe((await git(remote, 'rev-parse', 'main')).trim());
    expect((await git(root, 'log', '-1', '--format=%s')).trim()).toBe('Upgrade brain-mesh from 0.1.0 to 0.2.0');
    const files = (await git(root, 'show', '--name-only', '--format=', 'HEAD')).trim().split('\n');
    for (const f of files) expect(['mesh.yaml', 'AGENTS.md', '.gitignore', '.gitattributes', 'brains/.obsidian/app.json'], f).toContain(f);
    expect(files).toContain('mesh.yaml');
    expect(data.seeds).toContainEqual(expect.objectContaining({ path: 'brains/.obsidian/app.json', status: 'updated' }));
    expect(JSON.parse(await read(root, 'brains/.obsidian/app.json'))).toMatchObject({ alwaysUpdateLinks: true });
    expect((await git(root, 'status', '--porcelain')).trim()).toBe('');
  });

  it('dry run', async () => {
    const { root } = await setup();
    const before = await snapshot(root);
    const sha = await head(root);
    const r = await upgrade(root, '0.2.0', '--dry-run');
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ from: '0.1.0', to: '0.2.0', upgraded: true, dryRun: true, commit: null, pushed: false });
    expect(r.json().data.written.length).toBeGreaterThan(0);
    expect(await snapshot(root)).toEqual(before);
    expect(await head(root)).toBe(sha);
  });

  it('an edited mesh.yaml blocks upgrade but not its dry run', async () => {
    const { root } = await setup();
    await write(root, 'mesh.yaml', (await read(root, 'mesh.yaml')) + '# mine\n');
    const sha = await head(root);
    const dry = await upgrade(root, '0.2.0', '--dry-run');
    expect(dry.code, dry.out).toBe(0);
    const r = await upgrade(root);
    expect(r.code).toBe(1);
    expect(r.json().error).toMatchObject({ code: 'E_WORKSPACE_DIRTY', message: expect.stringContaining('and upgrade commits it') });
    expect(await head(root)).toBe(sha);
  });

  it('hand edits', async () => {
    const { root } = await setup();
    await write(root, 'AGENTS.md', (await read(root, 'AGENTS.md')) + 'A line I added by hand.\n');
    await git(root, 'commit', '-q', '-am', 'edit');
    const r = await upgrade(root);
    expect(r.code, r.out).toBe(0);
    const overwritten = r.json().data.overwritten as { path: string; diff: string }[];
    expect(overwritten.map((o) => o.path)).toEqual(['AGENTS.md']);
    expect(overwritten[0]!.diff).toMatch(/^-A line I added by hand\.$/m);
    expect(codes(r)).toContain('W_HAND_EDIT_OVERWRITTEN');
    expect(await read(root, 'AGENTS.md')).not.toContain('A line I added by hand.');
  });

  it('template files', async () => {
    const { root } = await setup();
    const mine = '{\n  "useMarkdownLinks": true,\n  "newLinkFormat": "relative",\n  "theme": "obsidian"\n}\n';
    await write(root, 'brains/.obsidian/app.json', mine);
    await git(root, 'commit', '-q', '-am', 'theme');
    const r = await upgrade(root);
    expect(r.code, r.out).toBe(0);
    const seed = (r.json().data.seeds as { path: string; status: string; diff: string }[]).find((s) => s.path === 'brains/.obsidian/app.json')!;
    expect(seed.status).toBe('kept');
    expect(seed.diff).toMatch(/^\+\s+"alwaysUpdateLinks": true$/m);
    const kept = (r.json().warnings as { code: string; message: string }[]).find((w) => w.code === 'W_SEED_KEPT')!;
    expect(kept.message).toContain('--accept brains/.obsidian/app.json');
    expect(await read(root, 'brains/.obsidian/app.json')).toBe(mine);

    const again = await upgrade(root, '0.2.0', '--accept', 'brains/.obsidian/app.json');
    expect(again.code, again.out).toBe(0);
    expect(again.json().data.seeds).toContainEqual(expect.objectContaining({ path: 'brains/.obsidian/app.json', status: 'accepted' }));
    expect(JSON.parse(await read(root, 'brains/.obsidian/app.json'))).toMatchObject({ alwaysUpdateLinks: true, theme: 'obsidian' });
  });

  it('does not commit a template file it did not write', async () => {
    const { root, remote } = await setup();
    expect((await upgrade(root)).code).toBe(0);
    const obsidian = JSON.stringify({ ...JSON.parse(await read(root, 'brains/.obsidian/app.json')), theme: 'moonstone' }, null, 2) + '\n';
    await write(root, 'brains/.obsidian/app.json', obsidian);
    const sha = await head(root);
    const again = await upgrade(root);
    expect(again.code, again.out).toBe(0);
    expect(again.json().data.commit).toBeNull();
    expect(await head(root)).toBe(sha);
    expect((await git(remote, 'rev-parse', 'main')).trim()).toBe(sha);
    expect(await read(root, 'brains/.obsidian/app.json')).toBe(obsidian);

    const kept = await setup();
    const mine = '{\n  "useMarkdownLinks": true,\n  "theme": "obsidian"\n}\n';
    await write(kept.root, 'brains/.obsidian/app.json', mine);
    const r = await upgrade(kept.root);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data.seeds).toContainEqual(expect.objectContaining({ path: 'brains/.obsidian/app.json', status: 'kept' }));
    expect((await git(kept.root, 'show', '--name-only', '--format=', 'HEAD')).trim().split('\n')).not.toContain('brains/.obsidian/app.json');
    expect((await git(kept.root, 'status', '--porcelain')).trim()).toBe('M brains/.obsidian/app.json');
  });

  it('overrides', async () => {
    const { root } = await setup();
    const local = '---\nname: ask\ndescription: My own ask. Use when I say so.\n---\n# My ask\n';
    await writeFiles(root, { '.local/skills/ask/SKILL.md': local });
    const r = await upgrade(root);
    expect(r.code, r.out).toBe(0);
    const overrides = r.json().data.overrides as { name: string; kind: string; status: string; diff: string }[];
    expect(overrides.map(({ name, kind, status }) => ({ name, kind, status }))).toEqual([{ name: 'ask', kind: 'skill', status: 'changed' }]);
    expect(overrides[0]!.diff).toMatch(new RegExp(`^-${OLD_ASK_LINE.replace('.', '\\.')}$`, 'm'));
    expect(codes(r)).toContain('W_OVERRIDE_UPSTREAM');
    expect(await read(root, '.claude/skills/ask/SKILL.md')).toBe(local);
  });

  it('idempotent', async () => {
    const { root } = await setup();
    expect((await upgrade(root)).code).toBe(0);
    const r = await upgrade(root);
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ from: '0.2.0', to: '0.2.0', upgraded: false, written: [], commit: null });
  });

  it('refusals', async () => {
    const { root } = await setup();
    const before = await snapshot(root);
    const to = await upgrade(root, '0.2.0', '--to', '0.3.0');
    expect(to.json().error).toMatchObject({ code: 'E_PIN_MISMATCH', message: expect.stringContaining('npx -y brain-mesh-ai-workspace@0.3.0 upgrade') });
    expect((await upgrade(root, '0.0.9')).json().error.code).toBe('E_DOWNGRADE');
    expect((await upgrade(root, '0.2.0', '--accept', 'notes.md')).json().error.code).toBe('E_USAGE');
    expect(await snapshot(root)).toEqual(before);
    await rm(join(root, '.mesh', 'render.json'));
    const norecord = await upgrade(root);
    expect(norecord.json().error).toMatchObject({ code: 'E_NO_RENDER_RECORD', message: expect.stringContaining('npx -y brain-mesh-ai-workspace@0.1.0 init') });
    const empty = await tempDir('bm no ws ');
    expect((await upgrade(empty)).json().error.code).toBe('E_NO_WORKSPACE');
  });

  describe('a failed workspace commit', () => {
    /** A pre-commit hook that fails once, then deletes itself. */
    const failNextCommit = async (root: string) => {
      const hooks = await tempDir('bm hooks ');
      await writeFiles(hooks, { 'pre-commit': '#!/bin/sh\nrm -f -- "$0"\necho "hook says no" >&2\nexit 1\n' });
      await chmod(join(hooks, 'pre-commit'), 0o755);
      await git(root, 'config', 'core.hooksPath', hooks.replace(/\\/g, '/'));
    };

    it('a re-run after a failed workspace commit upgrades from the HEAD pin', async () => {
      const { root } = await setup();
      await failNextCommit(root);
      const failed = await upgrade(root);
      expect(failed.code).not.toBe(0);
      expect(failed.json().error.message).toMatch(/; the upgrade to 0\.2\.0 is written but not committed: fix the problem and run upgrade again$/);
      const r = await upgrade(root);
      expect(r.code, r.out).toBe(0);
      expect(r.json().data.from).toBe('0.1.0');
      expect((await git(root, 'log', '-1', '--format=%s')).trim()).toBe('Upgrade brain-mesh from 0.1.0 to 0.2.0');
      expect((await git(root, 'status', '--porcelain')).trim()).toBe('');
    });

    it('a re-run commits the app.json that the failed run accepted', async () => {
      const { root } = await setup();
      const mine = '{\n  "useMarkdownLinks": true,\n  "newLinkFormat": "relative",\n  "theme": "obsidian"\n}\n';
      await write(root, 'brains/.obsidian/app.json', mine);
      await git(root, 'commit', '-q', '-am', 'theme');
      await failNextCommit(root);
      expect((await upgrade(root, '0.2.0', '--accept', 'brains/.obsidian/app.json')).code).not.toBe(0);
      const r = await upgrade(root, '0.2.0', '--accept', 'brains/.obsidian/app.json');
      expect(r.code, r.out).toBe(0);
      expect((await git(root, 'show', '--name-only', '--format=', 'HEAD')).trim().split('\n')).toContain('brains/.obsidian/app.json');
      expect(JSON.parse(await read(root, 'brains/.obsidian/app.json'))).toMatchObject({ alwaysUpdateLinks: true, theme: 'obsidian' });
      expect((await git(root, 'status', '--porcelain')).trim()).toBe('');
    });

    it('a re-run leaves an app.json edit that is not the accepted merge', async () => {
      const { root } = await setup();
      await write(root, 'brains/.obsidian/app.json', '{\n  "useMarkdownLinks": true,\n  "newLinkFormat": "relative",\n  "theme": "obsidian"\n}\n');
      await git(root, 'commit', '-q', '-am', 'theme');
      await failNextCommit(root);
      await upgrade(root, '0.2.0', '--accept', 'brains/.obsidian/app.json');
      await write(root, 'brains/.obsidian/app.json', (await read(root, 'brains/.obsidian/app.json')).replace('"obsidian"', '"dark"'));
      const r = await upgrade(root);
      expect(r.code, r.out).toBe(0);
      expect((await git(root, 'show', '--name-only', '--format=', 'HEAD')).trim().split('\n')).not.toContain('brains/.obsidian/app.json');
      expect(await read(root, 'brains/.obsidian/app.json')).toContain('"theme": "dark"');
    });

    it('a hand edit next to the pin still refuses', async () => {
      const { root } = await setup();
      await failNextCommit(root);
      await upgrade(root);
      await write(root, 'mesh.yaml', (await read(root, 'mesh.yaml')) + '# mine\n');
      const r = await upgrade(root);
      expect(r.code).not.toBe(0);
      expect(r.json().error.code).toBe('E_WORKSPACE_DIRTY');
    });
  });

  describe('the personal brain', () => {
    /** The personal brain as an older release made it: schema 1, no `types/`. */
    const toSchema1 = async (root: string) => {
      const file = join(root, 'brains', 'personal', 'brain.yaml');
      await writeFile(file, (await readFile(file, 'utf8')).replace('schema: 3', 'schema: 1'));
      await rm(join(root, 'brains', 'personal', 'types'), { recursive: true, force: true });
    };
    /** A pre-commit hook that rejects any commit staging the personal brain: the dry run and the write succeed, the commit fails. */
    const failPersonalCommits = async (root: string) => {
      const hooks = await tempDir('bm hooks ');
      const hook = '#!/bin/sh\nif git diff --cached --name-only | grep -q "^brains/personal/"; then echo "hook says no" >&2; exit 1; fi\n';
      await writeFiles(hooks, { 'pre-commit': hook });
      await chmod(join(hooks, 'pre-commit'), 0o755); // git skips a hook without the executable bit on POSIX
      await git(root, 'config', 'core.hooksPath', hooks.replace(/\\/g, '/'));
    };
    const subjects = async (root: string) => (await git(root, 'log', '-2', '--format=%s')).trim().split('\n');

    it('moves to the newest schema in a second commit', async () => {
      const { root, remote } = await setup('0.1.0', toSchema1);
      const r = await upgrade(root);
      expect(r.code, r.out).toBe(0);
      expect(r.json().data.brainUpgrade).toEqual({ from: 1, to: 3 });
      expect((await git(root, 'show', '--name-only', '--format=', 'HEAD~1')).trim().split('\n').filter((f) => f.startsWith('brains/personal/'))).toEqual([]);
      expect(await subjects(root)).toEqual(['Upgrade personal brain schema from 1 to 3', 'Upgrade brain-mesh from 0.1.0 to 0.2.0']);
      const files = (await git(root, 'show', '--name-only', '--format=', 'HEAD')).trim().split('\n');
      expect(files).toContain('brains/personal/brain.yaml');
      for (const f of files) expect(f.startsWith('brains/personal/'), f).toBe(true);
      expect(await read(root, 'brains/personal/brain.yaml')).toContain('schema: 3');
      expect(r.json().data.commit).toBe((await git(root, 'rev-parse', 'HEAD~1')).trim());
      expect((await git(remote, 'rev-parse', 'main')).trim()).toBe(await head(root));
      expect((await git(root, 'status', '--porcelain')).trim()).toBe('');
      const text = await run(['upgrade'], (await setup('0.1.0', toSchema1)).root, [upgradeCommandFor({ version: '0.2.0' })]);
      expect(text.out).toContain('Upgraded the personal brain from schema 1 to 3.');
    });

    it('dry run reports it and writes nothing', async () => {
      const { root } = await setup('0.1.0', toSchema1);
      const before = await snapshot(root);
      const sha = await head(root);
      const r = await upgrade(root, '0.2.0', '--dry-run');
      expect(r.code, r.out).toBe(0);
      expect(r.json().data.brainUpgrade).toEqual({ from: 1, to: 3 });
      const text = await run(['upgrade', '--dry-run'], root, [upgradeCommandFor({ version: '0.2.0' })]);
      expect(text.out).toContain('Would upgrade the personal brain from schema 1 to 3.');
      expect(await snapshot(root)).toEqual(before);
      expect(await head(root)).toBe(sha);
    });

    it('a dry run reports the personal brain skip', async () => {
      const { root } = await setup('0.1.0', toSchema1);
      await write(root, 'brains/personal/notes/new.md', '---\ntype: note\nsummary: New.\nupdated: 2026-11-27\n---\n# New\n');
      const r = await upgrade(root, '0.2.0', '--dry-run');
      expect(r.code, r.out).toBe(0);
      expect(r.json().data.brainUpgrade).toBeNull();
      expect(r.json().warnings).toContainEqual({ code: 'W_BRAIN_UPGRADE_SKIPPED', message: expect.stringMatching(/^the personal brain would not be upgraded: brains\/personal\/notes\/new\.md have uncommitted changes/) });
    });

    it('an invalid personal brain.yaml is skipped with a warning', async () => {
      const { root } = await setup('0.1.0', async (r) => {
        await write(r, 'brains/personal/brain.yaml', 'not: [valid\n');
      });
      const r = await upgrade(root);
      expect(r.code, r.out).toBe(0);
      expect(r.json().data.brainUpgrade).toBeNull();
      expect(r.json().warnings).toContainEqual({ code: 'W_BRAIN_UPGRADE_SKIPPED', message: expect.stringMatching(/^the personal brain was not upgraded: .*; run brain-mesh doctor personal$/) });
      expect(await read(root, 'mesh.yaml')).toContain('brain_mesh: 0.2.0');
    });

    it('uncommitted edits to a file it would change are left alone', async () => {
      const { root } = await setup('0.1.0', toSchema1);
      const mine = (await read(root, 'brains/personal/brain.yaml')) + '# my own edit\n';
      await write(root, 'brains/personal/brain.yaml', mine);
      const r = await upgrade(root);
      expect(r.code, r.out).toBe(0);
      expect(r.json().data.brainUpgrade).toBeNull();
      expect(r.json().warnings).toContainEqual({ code: 'W_BRAIN_UPGRADE_SKIPPED', message: expect.stringContaining('brains/personal/brain.yaml have uncommitted changes; commit them, then run upgrade again') });
      expect(await read(root, 'brains/personal/brain.yaml')).toBe(mine);
      expect((await git(root, 'status', '--porcelain')).trim()).toBe('M brains/personal/brain.yaml');
      expect((await git(root, 'log', '-1', '--format=%s')).trim()).toBe('Upgrade brain-mesh from 0.1.0 to 0.2.0');
    });

    it('an uncommitted note anywhere in the personal brain skips its upgrade', async () => {
      const { root } = await setup('0.1.0', toSchema1);
      await write(root, 'brains/personal/notes/new.md', '---\ntype: note\nsummary: New.\nupdated: 2026-11-27\n---\n# New\n');
      const r = await upgrade(root);
      expect(r.code, r.out).toBe(0);
      expect(r.json().data.brainUpgrade).toBeNull();
      expect(r.json().warnings).toContainEqual({ code: 'W_BRAIN_UPGRADE_SKIPPED', message: expect.stringContaining('brains/personal/notes/new.md have uncommitted changes') });
      expect(await read(root, 'brains/personal/brain.yaml')).toContain('schema: 1');
    });

    it('an uncommitted capture in the inbox does not block it', async () => {
      const { root } = await setup('0.1.0', toSchema1);
      await write(root, 'brains/personal/inbox/capture.md', 'raw\n');
      const r = await upgrade(root);
      expect(r.code, r.out).toBe(0);
      expect(r.json().data.brainUpgrade).toEqual({ from: 1, to: 3 });
      expect((await git(root, 'status', '--porcelain')).trim()).toBe('?? brains/personal/inbox/capture.md');
    });

    it('a failed personal brain write is undone and the workspace upgrade is pushed', async () => {
      const { root, remote } = await setup('0.1.0', toSchema1);
      // The dry run reads fine; only the personal commit fails, after the write has changed brain.yaml and added types/.
      await failPersonalCommits(root);
      const r = await upgrade(root);
      expect(r.code, r.out).toBe(0);
      expect(r.json().data.brainUpgrade).toBeNull();
      expect(r.json().data.pushed).toBe(true);
      expect(r.json().warnings).toContainEqual({ code: 'W_BRAIN_UPGRADE_SKIPPED', message: expect.stringMatching(/was not upgraded: .*hook says no/s) });
      expect((await git(remote, 'log', '-5', '--format=%s', 'main')).split('\n')).toContain('Upgrade brain-mesh from 0.1.0 to 0.2.0');
      expect((await git(root, 'status', '--porcelain', '--', 'brains/personal')).trim()).toBe('');
      expect(await read(root, 'brains/personal/brain.yaml')).toContain('schema: 1');
    });

    it('an uncommitted daily note does not block the schema move', async () => {
      const { root } = await setup('0.1.0', toSchema1);
      await write(root, 'brains/personal/daily/2026-12-02.md', '---\ntype: daily\nsummary: Today.\nupdated: 2026-12-02\n---\n# Today\n');
      const r = await upgrade(root);
      expect(r.code, r.out).toBe(0);
      expect(r.json().data.brainUpgrade).toEqual({ from: 1, to: 3 });
      expect((await git(root, 'status', '--porcelain')).trim()).toBe('?? brains/personal/daily/2026-12-02.md');
    });

    it('a failed personal upgrade leaves captures and daily notes that were already there', async () => {
      const { root } = await setup('0.1.0', toSchema1);
      await failPersonalCommits(root);
      await writeFiles(root, { 'brains/personal/inbox/capture.md': 'raw\n', 'brains/personal/daily/2026-12-02.md': 'today\n' });
      const r = await upgrade(root);
      expect(r.code, r.out).toBe(0);
      expect(r.json().data.brainUpgrade).toBeNull();
      expect(r.json().warnings).toContainEqual({ code: 'W_BRAIN_UPGRADE_SKIPPED', message: expect.stringContaining('its files were put back') });
      expect(await read(root, 'brains/personal/inbox/capture.md')).toBe('raw\n');
      expect(await read(root, 'brains/personal/daily/2026-12-02.md')).toBe('today\n');
      expect((await git(root, 'status', '--porcelain', '--', 'brains/personal')).trim().split('\n').sort()).toEqual(['?? brains/personal/daily/2026-12-02.md', '?? brains/personal/inbox/capture.md']);
      expect(await read(root, 'brains/personal/brain.yaml')).toContain('schema: 1');
    });

    it('a note whose relation key is not a link keeps the personal brain on schema 2', async () => {
      const note = '---\ntype: note\nsummary: A note.\nupdated: 2026-11-27\npart_of: Project X\n---\n# N\n';
      const { root } = await setup('0.1.0', async (r) => {
        const file = join(r, 'brains', 'personal', 'brain.yaml');
        await writeFile(file, (await readFile(file, 'utf8')).replace('schema: 3', 'schema: 2'));
        await write(r, 'brains/personal/notes/n.md', note);
      });
      for (const dry of [['--dry-run'], []]) {
        const r = await upgrade(root, '0.2.0', ...dry);
        expect(r.code, r.out).toBe(0);
        expect(r.json().data.brainUpgrade).toBeNull();
        expect(r.json().warnings).toContainEqual({
          code: 'W_BRAIN_UPGRADE_SKIPPED',
          message: `the personal brain ${dry.length > 0 ? 'would not be' : 'was not'} upgraded: on schema 3 these frontmatter keys must be relative links to .md notes: notes/n.md (part_of); rename or fix them, then run upgrade again`,
        });
      }
      expect(await read(root, 'brains/personal/brain.yaml')).toContain('schema: 2');
      expect(await read(root, 'brains/personal/notes/n.md')).toBe(note);
      expect((await git(root, 'status', '--porcelain')).trim()).toBe('');
    });

    it('a second upgrade has nothing to do', async () => {
      const { root } = await setup('0.1.0', toSchema1);
      expect((await upgrade(root)).code).toBe(0);
      const sha = await head(root);
      const again = await upgrade(root);
      expect(again.json().data.brainUpgrade).toBeNull();
      expect(await head(root)).toBe(sha);
    });
  });

  it('prereleases', async () => {
    const { root } = await setup('0.1.0-alpha.5');
    expect((await upgrade(root, '0.1.0-alpha.4')).json().error.code).toBe('E_DOWNGRADE');
    const r = await upgrade(root, '0.1.0-alpha.6');
    expect(r.code, r.out).toBe(0);
    expect(r.json().data).toMatchObject({ from: '0.1.0-alpha.5', to: '0.1.0-alpha.6', upgraded: true });
  });
});
