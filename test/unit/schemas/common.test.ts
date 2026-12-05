import { describe, expect, it } from 'vitest';
import { Owner } from '../../../src/schemas/common.js';

describe('Owner', () => {
  it.each(['@octo-user', '@acme/platform', '@acme/team.name_1'])('accepts %s', (v) => expect(Owner.safeParse(v).success).toBe(true));
  it.each(['@a--b', '@trailing-', `@${'a'.repeat(40)}`, '@org-/team', 'octo', '@acme/'])('rejects %s', (v) =>
    expect(Owner.safeParse(v).success).toBe(false));
});
