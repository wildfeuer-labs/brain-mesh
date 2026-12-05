import { describe, expect, it } from 'vitest';
import { REGISTRY_VERSION, RegistryEntrySchema, RegistryFileSchema } from '../../../src/schemas/registry.js';

const ENTRY = {
  id: 'team-handbook',
  name: 'Team handbook',
  url: 'https://github.com/acme/team-handbook',
  description: 'How the team works.',
  topics: ['onboarding', 'process'],
  owner: '@acme/platform',
  out_of_scope: 'Customer data.',
};

describe('RegistryEntrySchema', () => {
  it('parses a full entry', () => expect(RegistryEntrySchema.parse(ENTRY)).toEqual(ENTRY));
  it('topics and out_of_scope are optional', () => {
    const { topics, out_of_scope, ...min } = ENTRY;
    expect(RegistryEntrySchema.safeParse(min).success).toBe(true);
  });
  it('requires an owner', () => {
    const { owner, ...rest } = ENTRY;
    expect(RegistryEntrySchema.safeParse(rest).success).toBe(false);
  });
  it('rejects unknown keys', () => expect(RegistryEntrySchema.safeParse({ ...ENTRY, extra: 1 }).success).toBe(false));
  it('rejects topics that are not kebab-case', () => expect(RegistryEntrySchema.safeParse({ ...ENTRY, topics: ['CI'] }).success).toBe(false));
  it('rejects a url that starts with a dash', () => {
    const r = RegistryEntrySchema.safeParse({ ...ENTRY, url: '--upload-pack=touch x' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('must not start with "-"');
  });
  it('rejects empty name, url and description', () => {
    for (const k of ['name', 'url', 'description']) expect(RegistryEntrySchema.safeParse({ ...ENTRY, [k]: '' }).success).toBe(false);
  });
});

describe('RegistryFileSchema', () => {
  it('accepts version 1 only', () => {
    expect(REGISTRY_VERSION).toBe(1);
    expect(RegistryFileSchema.safeParse({ version: 1 }).success).toBe(true);
    expect(RegistryFileSchema.safeParse({ version: 2 }).success).toBe(false);
    expect(RegistryFileSchema.safeParse({ version: 1, x: 1 }).success).toBe(false);
  });
});
