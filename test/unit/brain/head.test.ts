import { describe, expect, it } from 'vitest';
import { noteHead } from '../../../src/brain/head.js';

describe('noteHead', () => {
  it('takes the title from the first # heading, and type and summary from the frontmatter', () => {
    const head = noteHead('notes/a.md', 'text\n## Sub\n# Use C# ##\n# Later\n', { type: 'decision', summary: 'Why C#' });
    expect(head).toStrictEqual({ title: 'Use C#', type: 'decision', summary: 'Why C#' });
  });

  it('skips a heading in a code fence', () => {
    expect(noteHead('notes/a.md', '```\n# Not this\n```\n~~~\n# Nor this\n~~~\n# Real\n', null).title).toBe('Real');
  });

  it('uses the file stem without a heading', () => {
    expect(noteHead('brains/p/notes/runner-pools.md', 'no heading\n', null)).toStrictEqual({ title: 'runner-pools', type: null, summary: null });
  });

  it('a summary or type that is not a string is null', () => {
    expect(noteHead('a.md', '# A\n', { type: 3, summary: ['x'] })).toStrictEqual({ title: 'A', type: null, summary: null });
  });
});
