import { join } from 'node:path';
import { execa } from 'execa';
import { describe, expect, inject, it } from 'vitest';
import { ciWorkflowText } from '../../src/generate/ci-workflow.js';
import { brainFiles, sharedManifest } from '../../src/render/brain.js';
import { fixture, tempDir, writeTree } from '../helpers/fixtures.js';
import { isolateGit } from '../helpers/git-env.js';
import { npxOptions } from '../helpers/npx-env.js';

describe('doctor from the packed tarball', () => {
  it('doctor runs from the packed tarball', async () => {
    const cwd = await fixture('workspace-full'); // no git step: the read mount has no .git
    // the cache sits at the workspace root, outside brains/, so doctor never sees it
    const npx = npxOptions(join(cwd, 'npm cache'));
    const r = await execa('npx', ['-y', '--package', inject('tarball'), 'brain-mesh', 'doctor', '--offline', '--json'], { cwd, ...npx, reject: false });
    const e = JSON.parse(r.stdout);
    expect(r.exitCode, r.stdout).toBe(0);
    expect(e.data.findings.filter((f: { severity: string }) => f.severity !== 'info')).toEqual([]);
    expect(e.warnings[0].code).toBe('W_GIT_STATUS');
    // the fixture's contribute mount is on github.com; --offline keeps the run off the network
    expect(e.warnings.map((w: { code: string }) => w.code)).toContain('W_NETWORK_SKIPPED');
  });

  it('the workflow command fails a brain with a doctor error and passes a clean one', async () => {
    await isolateGit();
    const root = await tempDir();
    // the folder name is the brain id; the npm cache sits beside it, outside the checked repo
    const dir = join(root, 'brain-team-x');
    const m = sharedManifest({ id: 'brain-team-x', name: 'Team X', description: 'Team X notes.', owner: '@acme/x' });
    await writeTree(dir, Object.fromEntries(brainFiles(m)));
    await execa('git', ['init', '-q'], { cwd: dir });
    await execa('git', ['add', '-A'], { cwd: dir });
    await execa('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
    const npx = npxOptions(join(root, 'npm cache'));
    const doctorCi = () => execa('npx', ['-y', '--package', inject('tarball'), 'brain-mesh', 'doctor', '--ci', '--json'], { cwd: dir, ...npx, reject: false });

    const clean = await doctorCi();
    expect(clean.exitCode, clean.stdout).toBe(0);

    await writeTree(dir, { 'notes/jane.md': '---\ntype: person\nsummary: A test note\nsalary: 3\nupdated: 2026-11-21\n---\n# Test\n' });
    const bad = await doctorCi();
    expect(bad.exitCode, bad.stdout).toBe(1);
    expect(JSON.parse(bad.stdout).data.findings).toContainEqual(expect.objectContaining({ code: 'person-key-not-allowed', path: 'notes/jane.md' }));
  });

  it('the template still runs doctor --ci', () => {
    expect(ciWorkflowText()).toMatch(/\.bin\/brain-mesh" doctor --ci'\n/);
  });
});
