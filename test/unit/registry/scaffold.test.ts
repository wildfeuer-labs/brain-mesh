import { describe, expect, it } from 'vitest';
import { registryFiles } from '../../../src/registry/scaffold.js';
import { validateRegistry } from '../../../src/registry/validate.js';
import { tempDir, writeTree } from '../../helpers/fixtures.js';

describe('registryFiles', () => {
  it('has the three files', async () => {
    const files = await registryFiles('0.3.0');
    expect(Object.keys(files).sort()).toEqual(['.github/workflows/registry.yml', 'README.md', 'registry.yaml']);
    expect(files['registry.yaml']).toBe('version: 1\n');
    expect(files['README.md']).toContain('brain-mesh-ai-workspace@0.3.0');
  });

  it('writes the pinned check, with GitHub expressions left alone', async () => {
    const wf = (await registryFiles('0.3.0'))['.github/workflows/registry.yml']!;
    expect(wf).toContain('brain-mesh-ai-workspace@0.3.0');
    expect(wf).toContain('registry check --base ${{ github.event.pull_request.base.sha }}');
    expect(wf).not.toContain('{{pin}}');
    expect(wf).toContain('${{ github.event.pull_request.number }}');
    expect(wf).toContain('node-version: 22');
  });

  it('the check job reads, with full history', async () => {
    const wf = (await registryFiles('0.3.0'))['.github/workflows/registry.yml']!;
    const check = wf.slice(wf.indexOf('  check:'), wf.indexOf('  merge:'));
    expect(check).toContain('fetch-depth: 0');
    expect(check).toContain('contents: read');
    expect(check).toContain('id: check');
    expect(check).toContain('auto_merge: ${{ steps.check.outputs.auto_merge }}');
  });

  it('the merge job merges only a plain addition, directly and deleting the branch first', async () => {
    const wf = (await registryFiles('0.3.0'))['.github/workflows/registry.yml']!;
    const merge = wf.slice(wf.indexOf('  merge:'));
    expect(merge).toContain("if: needs.check.outputs.auto_merge == 'true'");
    expect(merge).toContain('contents: write');
    expect(merge).toContain('pull-requests: write');
    expect(merge).toContain(
      'gh pr merge "$PR" --repo "$GITHUB_REPOSITORY" --match-head-commit "$HEAD_SHA" --squash --delete-branch || gh pr merge "$PR" --repo "$GITHUB_REPOSITORY" --match-head-commit "$HEAD_SHA" --auto --squash',
    );
    expect(merge).toContain('HEAD_SHA: ${{ github.event.pull_request.head.sha }}');
    expect(merge).toContain('GH_TOKEN: ${{ github.token }}');
  });

  it('installs the CLI outside the checkout and runs that binary, never npx or npm in the checkout', async () => {
    const wf = (await registryFiles('0.3.0'))['.github/workflows/registry.yml']!;
    const check = wf.slice(wf.indexOf('  check:'), wf.indexOf('  merge:'));
    expect(check).not.toContain('npx');
    const steps = check.split(/\n {6}- /).slice(1);
    const install = steps.find((s) => s.includes('npm install'));
    expect(install).toBeDefined();
    expect(install).toContain('working-directory: ${{ runner.temp }}');
    expect(install).toContain('npm install --prefix "$RUNNER_TEMP/bm" brain-mesh-ai-workspace@0.3.0');
    expect(install).toContain('NPM_CONFIG_USERCONFIG: ${{ runner.temp }}/empty-npmrc');
    for (const s of steps.filter((s) => s !== install)) expect(s).not.toMatch(/\bnpm\b/);
    const run = steps.find((s) => s.includes('id: check'))!;
    expect(run).toContain('"$RUNNER_TEMP/bm/node_modules/.bin/brain-mesh" registry check');
    expect(run).not.toContain('working-directory');
  });

  it('is a valid, empty registry', async () => {
    const dir = await tempDir('bm scaffold ');
    await writeTree(dir, { ...(await registryFiles('0.3.0')), 'brains/.gitkeep': '' });
    expect((await validateRegistry(dir)).problems).toEqual([]);
  });
});
