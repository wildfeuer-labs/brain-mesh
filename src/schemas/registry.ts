import { z } from 'zod';
import { BrainId, Owner } from './common.js';

/** The registry format version, in the registry's `registry.yaml`. */
export const REGISTRY_VERSION = 1;

/** One brain listed in a registry. */
export const RegistryEntrySchema = z.strictObject({
  id: BrainId,
  name: z.string().min(1),
  url: z.string().min(1).refine((u) => !u.startsWith('-'), 'must not start with "-"'),
  description: z.string().min(1),
  topics: z.array(BrainId).optional(),
  owner: Owner,
  out_of_scope: z.string().optional(),
});

/** The registry's own marker file. */
export const RegistryFileSchema = z.strictObject({ version: z.literal(REGISTRY_VERSION) });

export type RegistryEntry = z.infer<typeof RegistryEntrySchema>;
