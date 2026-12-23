import { posix } from 'node:path';
import { placeOf } from '../doctor/layout.js';
import type { BrainModel } from '../workspace/load.js';

/** File stems that many folders share by design. */
const NOT_NOTES = new Set(['readme', 'index', 'agents', 'claude']);

/** Lowercase file stem to the brain-relative paths of the notes that have it. */
export function notesByStem(b: BrainModel): Map<string, string[]> {
  const byStem = new Map<string, string[]>();
  for (const note of b.notes) {
    if (placeOf(note.path).kind === 'ignored') continue;
    const stem = posix.basename(note.path, '.md').toLowerCase();
    if (NOT_NOTES.has(stem)) continue;
    byStem.set(stem, [...(byStem.get(stem) ?? []), note.path]);
  }
  return byStem;
}
