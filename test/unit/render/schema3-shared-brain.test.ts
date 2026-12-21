import { describe, expect, it } from 'vitest';
import { brainFiles, sharedManifest } from '../../../src/render/brain.js';

/**
 * Pins every generated file of a shared brain on schema 3: the CI workflow, AGENTS.md (agents and
 * types blocks, with the relation rule), CODEOWNERS and the MOC. Contributors run their workspace's
 * pinned core while the brain's CI runs `@latest`, so changing this snapshot changes every schema-3
 * brain and fails CI for contributors on older cores: it needs a schema bump.
 */
describe('schema-3 shared brain', () => {
  it('generates the same files', async () => {
    const files = brainFiles({ ...sharedManifest({ id: 'brain-sre', name: 'SRE', description: 'Reliability.', owner: '@acme/sre' }), schema: 3 });
    const text = [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([path, body]) => `==> ${path} <==\n${body}`).join('\n');
    await expect(text).toMatchFileSnapshot('__snapshots__/schema3-shared-brain.txt');
  });
});
