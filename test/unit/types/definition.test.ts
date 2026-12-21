import { describe, expect, it } from 'vitest';
import { parseDefinition } from '../../../src/types/definition.js';

describe('parseDefinition', () => {
  it('a field named kind that is not a mapping gets the field message, not unknown kind', () => {
    const r = parseDefinition('description: A thing.\nfields:\n  kind: 5\n', { extension: false });
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.message).not.toMatch(/unknown kind/);
  });

  it('kind links parses', () => {
    const r = parseDefinition('description: A thing.\nfields:\n  rel: { kind: links }\n', { extension: false });
    expect(r.ok).toBe(true);
  });

  it('the unknown-kind message lists links', () => {
    const r = parseDefinition('description: A thing.\nfields:\n  a: { kind: colour }\n', { extension: false });
    expect(r.ok ? '' : r.message).toMatch(/use string, number, boolean, date, list, enum, link or links$/);
  });

  it('an unknown kind on a field named kind still says unknown kind', () => {
    const r = parseDefinition('description: A thing.\nfields:\n  kind:\n    kind: colour\n', { extension: false });
    expect(r.ok ? '' : r.message).toMatch(/unknown kind colour/);
  });
});
