import type { BrainModel, NoteModel } from '../workspace/load.js';
import type { NoteType, TypeSet } from './model.js';
import { resolveTypes } from './resolve.js';

const cache = new WeakMap<BrainModel, TypeSet>();

/**
 * The types that apply in a brain: the built-ins of its schema plus its own definitions. A brain
 * without a readable manifest counts as schema 1. Memoized per model.
 *
 * `typesEntries` holds what sits directly in `types/` (dot entries aside, like everywhere else in
 * doctor). A subfolder is passed as the folder alone, so it is one finding, not one per file inside.
 */
export function typesOf(b: BrainModel): TypeSet {
  const hit = cache.get(b);
  if (hit !== undefined) return hit;
  const direct = (p: string) => p.startsWith('types/') && !p.slice('types/'.length).includes('/') && !p.slice('types/'.length).startsWith('.');
  const set = resolveTypes({
    schema: b.manifest?.schema ?? 1,
    brainType: b.type,
    typeFiles: b.typeFiles,
    typesEntries: [...b.files, ...b.dirs].filter(direct),
  });
  // `manifest-invalid` already reports a brain without a readable manifest; the schema-1 fallback is not a finding.
  if (b.manifest === null) set.problems = set.problems.filter((p) => p.code !== 'types-schema-too-old');
  cache.set(b, set);
  return set;
}

/** The type a note declares in its frontmatter, if it is a known one. */
export function noteType(types: TypeSet['types'], note: NoteModel): NoteType | undefined {
  return typeof note.frontmatter?.type === 'string' ? types.get(note.frontmatter.type) : undefined;
}
