import { describe, expect, it } from 'vitest';
import { loadWorkspace } from '../../../src/workspace/load.js';
import { resolveTarget, type ResolvedTarget } from '../../../src/workspace/targets.js';
import { fullWorkspace } from '../../helpers/workspace.js';

const FROM = 'brains/brain-team-platform/areas/ci/runner-pools.md';

describe('resolveTarget', () => {
  it.each<[string, ResolvedTarget]>([
    ['https://example.com/a.md', { kind: 'none' }],
    ['#heading', { kind: 'none' }],
    ['/etc/x.md', { kind: 'outside', inWorkspace: false }],
    ['../../../../../x.md', { kind: 'outside', inWorkspace: false }],
    ['../../../../mesh.yaml', { kind: 'outside', inWorkspace: true }],
    ['../../../personal/notes/reading-list.md', { kind: 'to-personal', path: 'brains/personal/notes/reading-list.md' }],
    ['runner-cache-strategy.md#why', { kind: 'ok', path: 'brains/brain-team-platform/areas/ci/runner-cache-strategy.md', brain: 'brain-team-platform' }],
    ['../../../Brain-Handbook/index.md', { kind: 'case', path: 'brains/Brain-Handbook/index.md', brain: 'Brain-Handbook', actual: 'brain-handbook' }],
    ['../../../brain-sre/notes/a.md', { kind: 'unmounted', path: 'brains/brain-sre/notes/a.md', brain: 'brain-sre' }],
    ['../../../brain-handbook/notes/nope.md', { kind: 'missing', path: 'brains/brain-handbook/notes/nope.md', brain: 'brain-handbook' }],
  ])('%s', async (url, expected) => {
    const ws = await loadWorkspace(await fullWorkspace());
    const b = ws.brains.find((x) => x.id === 'brain-team-platform')!;
    expect(resolveTarget(ws, b, FROM, url)).toStrictEqual(expected);
  });
});
