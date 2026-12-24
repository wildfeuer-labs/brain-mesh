import { describe, expect, it } from 'vitest';
import { upgradeCommitProblems } from '../../../scenarios/u1-upgrade.js';

const config = { files: ['AGENTS.md', 'mesh.yaml'] };
const schema = { files: ['brains/personal/AGENTS.md', 'brains/personal/brain.yaml'] };

describe('upgradeCommitProblems', () => {
  it('accepts the config commit, and the schema commit after it when the personal brain moved', () => {
    expect(upgradeCommitProblems([config], false)).toEqual([]);
    expect(upgradeCommitProblems([config, schema], true)).toEqual([]);
  });

  it('wants as many commits as the upgrade announced', () => {
    expect(upgradeCommitProblems([config, schema], false)).toEqual(['expected 1 commit, found 2']);
    expect(upgradeCommitProblems([config], true)).toEqual(['expected 2 commits, found 1']);
    expect(upgradeCommitProblems([config, schema, schema], true)).toEqual(['expected 2 commits, found 3']);
    expect(upgradeCommitProblems([], false)).toEqual(['expected 1 commit, found 0']);
  });

  it('names a file that belongs in neither commit', () => {
    expect(upgradeCommitProblems([{ files: ['mesh.yaml', 'tools/x.ts'] }], false)).toEqual(['commit 1 changed tools/x.ts']);
    expect(upgradeCommitProblems([config, { files: [...schema.files, 'mesh.yaml'] }], true)).toEqual(['commit 2 changed mesh.yaml']);
    expect(upgradeCommitProblems([{ files: ['AGENTS.md'] }], false)).toEqual(['commit 1 did not change mesh.yaml']);
  });
});
