import { describe, expect, it } from 'vitest';
import { CHECKS, checksMarkdown } from '../../../src/doctor/codes.js';

describe('CHECKS', () => {
  it('docs/doctor-checks.md is up to date', async () =>
    expect(checksMarkdown()).toMatchFileSnapshot('../../../docs/doctor-checks.md'));

  it('codes are kebab-case', () => {
    for (const code of Object.keys(CHECKS)) expect(code).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });

  it('49 checks', () => expect(Object.keys(CHECKS)).toHaveLength(49));

  it('fixable codes', () =>
    expect(Object.entries(CHECKS).filter(([, c]) => 'fixable' in c).map(([k]) => k)).toEqual(['links-to-outdated', 'moc-outdated', 'codeowners-outdated', 'ci-workflow-outdated', 'agents-md-outdated', 'claude-md-missing']));
});
