import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execa } from 'execa';
import { describe, expect, inject, it } from 'vitest';
import { tempDir } from '../helpers/fixtures.js';
import { npxOptions } from '../helpers/npx-env.js';
import { PKG_VERSION } from '../helpers/version.js';
import { fullWorkspace } from '../helpers/workspace.js';

/** For a cached call. Windows CI runners need 6–13 s while the unit tests run beside it. */
const CACHED_LIMIT_MS = 15_000;

describe('npx from the packed tarball', () => {
  it('runs version --json through npx from the packed tarball, cold then cached', async () => {
    const tarball = inject('tarball');
    const cwd = await tempDir('bm e2e-'); // contains a space
    const npx = npxOptions(join(cwd, 'npm cache'));
    const timed = async () => {
      const t0 = performance.now();
      const r = await execa('npx', ['-y', '--package', tarball, 'brain-mesh', 'version', '--json'], { cwd, ...npx });
      return { r, ms: Math.round(performance.now() - t0) };
    };
    const cold = await timed();
    // Best of up to three: one slow moment of a busy runner says nothing about npx (run 51396610492: 22.5 s).
    const cached = [await timed()];
    const best = () => Math.min(...cached.map((c) => c.ms));
    while (best() >= CACHED_LIMIT_MS && cached.length < 3) cached.push(await timed());
    for (const { r } of [cold, ...cached]) {
      expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, command: 'version', data: { version: PKG_VERSION } });
    }
    console.log(`npx timing on ${process.platform}: cold ${cold.ms} ms, cached ${cached.map((c) => c.ms).join(', ')} ms`);
    expect(best()).toBeLessThan(CACHED_LIMIT_MS);
  }, 300_000);

  it('exits 2 with a usage envelope through the bin', async () => {
    const cwd = await tempDir('bm e2e-');
    const r = await execa('npx', ['-y', '--package', inject('tarball'), 'brain-mesh', 'nope', '--json'], {
      cwd,
      ...npxOptions(join(cwd, 'npm cache')),
      reject: false,
    });
    expect(r.exitCode).toBe(2);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: false, error: { code: 'E_USAGE' } });
  });
});

describe('the package ships the templates', () => {
  it('renders a workspace from the installed package', async () => {
    const prefix = await tempDir('bm install-');
    await execa('npm', ['install', '--no-save', '--no-audit', '--no-fund', '--prefix', prefix, inject('tarball')]);
    const pkg = join(prefix, 'node_modules', 'brain-mesh-ai-workspace');
    for (const p of [
      'templates/workspace/AGENTS.md',
      'templates/workspace/gitattributes',
      'templates/notes/note.md',
      'templates/hooks/pre-commit',
      'templates/hooks/mixed-commit.mjs',
      'templates/tools/package.json',
    ]) {
      await expect(access(join(pkg, ...p.split('/'))), p).resolves.toBeUndefined();
    }
    const mod = (await import(
      pathToFileURL(join(prefix, 'node_modules', 'brain-mesh-ai-workspace', 'dist', 'render', 'workspace.js')).href
    )) as typeof import('../../src/render/workspace.js');
    const root = await fullWorkspace();
    const r = await mod.renderWorkspace(root);
    expect(r.written).toContain('AGENTS.md');
    expect(r.written).toContain('.mesh/templates/notes/note.md');
    expect(r.written).toContain('.mesh/hooks/pre-commit');
    expect(r.written).toContain('.mesh/hooks/mixed-commit.mjs');
  });

  it('creates a workspace whose skills call the pinned version', async () => {
    const prefix = await tempDir('bm install-');
    await execa('npm', ['install', '--no-save', '--no-audit', '--no-fund', '--prefix', prefix, inject('tarball')]);
    const create = (await import(
      pathToFileURL(join(prefix, 'node_modules', 'brain-mesh-ai-workspace', 'dist', 'workspace', 'create.js')).href
    )) as typeof import('../../src/workspace/create.js');
    const root = await tempDir('bm ws-');
    await create.createWorkspace(root, { user: 'octo-user', pin: PKG_VERSION });
    for (const name of ['capture', 'ingest', 'ask']) {
      const text = await readFile(join(root, '.claude', 'skills', name, 'SKILL.md'), 'utf8');
      expect(text, name).toContain(`npx -y brain-mesh-ai-workspace@${PKG_VERSION} `);
    }
  });
});
