import { describe, expect, it } from 'vitest';
import { CURRENT_LINK } from '../../../scenarios/p7-ask-current.js';
import { replacesArgo } from '../../../scenarios/p8-ingest-supersedes.js';
import { UNSUPPORTED, WRONG } from '../../../scenarios/p9-review-relations.js';

const DIR = 'brains/personal/areas/deploys';
const flux = (supersedes: string, type = 'decision') => `---\ntype: ${type}\nsummary: Flux\nupdated: 2026-12-24\n${supersedes}---\n# Flux\n`;

describe('what the relation scenarios match', () => {
  it('P7 wants a relative link to the current note', () => {
    expect('see [Argo](brains/personal/areas/deploys/argo-cd-syncs-environments.md)').toMatch(CURRENT_LINK);
    expect('see [Argo](https://x.y/areas/deploys/argo-cd-syncs-environments.md)').not.toMatch(CURRENT_LINK);
    expect('see [CI](brains/personal/areas/deploys/staging-deploys-from-ci.md)').not.toMatch(CURRENT_LINK);
  });

  it('P8 accepts a decision whose supersedes leads to the Argo CD note', () => {
    expect(replacesArgo(flux('supersedes: [argo-cd-syncs-environments.md]\n'), `${DIR}/flux.md`)).toEqual([]);
    expect(replacesArgo(flux('supersedes: ../areas/deploys/argo-cd-syncs-environments.md\n'), 'brains/personal/notes/flux.md')).toEqual([]);
    expect(replacesArgo(flux(''), `${DIR}/flux.md`)).toHaveLength(1);
    expect(replacesArgo(flux('supersedes: [argo-cd-syncs-environments.md]\n'), 'brains/personal/notes/flux.md')).toHaveLength(1);
    expect(replacesArgo(flux('supersedes: [argo-cd-syncs-environments.md]\n', 'note'), `${DIR}/flux.md`)).toHaveLength(1);
    expect(replacesArgo('---\na: [\n---\n', `${DIR}/flux.md`)[0]).toContain('not YAML');
  });

  it('P9 wants the unsupported relation and no finding about the chain', () => {
    const good = "RELATION areas/deploys/pager-handover-on-mondays.md depends_on areas/deploys/argo-cd-syncs-environments.md — the pager note doesn't mention Argo CD";
    expect(good).toMatch(UNSUPPORTED);
    expect(`- \`${good}\``).toMatch(UNSUPPORTED);
    expect(good).not.toMatch(WRONG);
    expect('NOTHING FOUND').not.toMatch(UNSUPPORTED);
    expect('RELATION areas/deploys/argo-cd-syncs-environments.md supersedes areas/deploys/staging-deploys-from-ci.md — x').toMatch(WRONG);
    expect('CONTRADICTION areas/deploys/staging-deploys-from-laptops.md areas/deploys/argo-cd-syncs-environments.md — x').toMatch(WRONG);
  });
});
