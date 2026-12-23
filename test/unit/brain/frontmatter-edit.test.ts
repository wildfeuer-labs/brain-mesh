import { describe, expect, it } from 'vitest';
import { replaceFieldValues } from '../../../src/brain/frontmatter-edit.js';
import { parseNote } from '../../../src/brain/note.js';

const BODY = '# Test\n\nSee [old](old.md).\n\nsupersedes: old.md\n';
/** A note whose frontmatter holds `lines` between two other fields. */
const note = (lines: string) => `---\ntype: decision\n${lines}\nupdated: 2026-11-21\n---\n${BODY}`;
const NEW = '../../notes/old.md';
const change = (to = NEW, field = 'supersedes', from = 'old.md') => ({ field, from, to });

describe('replaceFieldValues', () => {
  it.each([
    ['plain', 'supersedes: old.md', `supersedes: ${NEW}`],
    ['single-quoted', "supersedes: 'old.md'", `supersedes: '${NEW}'`],
    ['double-quoted', 'supersedes: "old.md"', `supersedes: "${NEW}"`],
    ['double-quoted with an escape', 'supersedes: "old\\x2Emd"', `supersedes: "${NEW}"`],
    ['flow list', 'supersedes: [ a.md,  old.md , "old.md" ]', `supersedes: [ a.md,  ${NEW} , "${NEW}" ]`],
    ['flow list over several lines', "supersedes: [\n  a.md, # first\n  'old.md', # second\n]", `supersedes: [\n  a.md, # first\n  '${NEW}', # second\n]`],
    ['block list', "supersedes:\n  - a.md\n  - old.md\n  # why\n  - 'old.md'", `supersedes:\n  - a.md\n  - ${NEW}\n  # why\n  - '${NEW}'`],
    ['trailing comment', 'supersedes:   old.md   # was: old.md', `supersedes:   ${NEW}   # was: old.md`],
    ['anchor and tag', 'supersedes: &k !!str old.md', `supersedes: &k !!str ${NEW}`],
    ['another field with the same value', 'depends_on: old.md\nsupersedes: old.md\npart_of: [old.md]', `depends_on: old.md\nsupersedes: ${NEW}\npart_of: [old.md]`],
  ])('%s', (_name, before, after) => {
    expect(replaceFieldValues(note(before), [change()])).toBe(note(after));
  });

  it('keeps CRLF endings, a BOM, comments and quotes', () => {
    const text = (path: string) => `\uFEFF---\r\ntype: decision # t\r\nsupersedes: # list\r\n  - "${path}" # one\r\n  - b.md\r\nupdated: 2026-11-21\r\n---\r\n# T\r\nold.md\n`;
    expect(replaceFieldValues(text('old.md'), [change()])).toBe(text(NEW));
  });

  it('several changes in one note', () => {
    const changes = [change('longer/old.md'), change('b2.md', 'supersedes', 'b.md'), change('c.md', 'part_of')];
    expect(replaceFieldValues(note('part_of: old.md\nsupersedes: [old.md, b.md, old.md]'), changes)).toBe(note('part_of: c.md\nsupersedes: [longer/old.md, b2.md, longer/old.md]'));
  });

  it.each([
    ['plain', 'supersedes: old.md', "it's here.md", "supersedes: it's here.md"],
    ['single-quoted', "supersedes: 'old.md'", "it's #1, [a].md", "supersedes: 'it''s #1, [a].md'"],
    ['double-quoted', 'supersedes: "old.md"', 'a "b" \\c: d.md', 'supersedes: "a \\"b\\" \\\\c: d.md"'],
    ['a comma in a plain block list', 'supersedes:\n  - old.md', 'a, b.md', 'supersedes:\n  - a, b.md'],
  ])('special characters, %s', (_name, before, to, after) => {
    const next = replaceFieldValues(note(before), [change(to)]);
    expect(next).toBe(note(after));
    expect([parseNote(next!).frontmatter!.supersedes].flat()).toEqual([to]);
  });

  it.each([
    ['a comma in a plain flow list', 'supersedes: [old.md]', 'a, b.md'],
    ['a bracket in a plain flow list', 'supersedes: [old.md]', 'a]b.md'],
    ['a comment in a plain scalar', 'supersedes: old.md', 'a #b.md'],
    ['a key in a plain scalar', 'supersedes:\n  - old.md', 'a: b.md'],
    ['an indicator at the start of a plain scalar', 'supersedes: old.md', '@a.md'],
    ['an anchor at the start of a plain scalar', 'supersedes: old.md', '&a b.md'],
  ])('refuses %s', (_name, before, to) => {
    expect(replaceFieldValues(note(before), [change(to)])).toBeNull();
  });

  it.each([
    ['folded block scalar', 'supersedes: >-\n  old.md'],
    ['literal block scalar in a list', 'supersedes:\n  - |-\n    old.md'],
    ['alias', 'depends_on: &k old.md\nsupersedes: *k'],
    ['alias in a list', 'depends_on: &k old.md\nsupersedes: [old.md, *k]'],
    ['alias of a list', 'depends_on: &k [old.md]\nsupersedes: *k'],
    ['value that an alias elsewhere repeats', 'supersedes: &k old.md\ndepends_on: *k'],
    ['list that an alias elsewhere repeats', 'supersedes: &k [old.md]\ndepends_on: *k'],
    ['value that is not there', 'supersedes: a.md'],
    ['value deeper in the field', 'supersedes: [[old.md]]'],
    ['field that is not there', 'depends_on: old.md'],
    ['unparsable frontmatter', 'supersedes: old.md\npart_of: [a.md'],
    ['duplicate key', 'supersedes: old.md\nsupersedes: old.md'],
  ])('refuses: %s', (_name, lines) => {
    expect(replaceFieldValues(note(lines), [change()])).toBeNull();
  });

  it('an alias with another value does not stop the edit', () => {
    expect(replaceFieldValues(note('depends_on: &k a.md\nsupersedes: [*k, old.md]'), [change()])).toBe(note(`depends_on: &k a.md\nsupersedes: [*k, ${NEW}]`));
  });

  it('refuses a note without closed frontmatter', () => {
    expect(replaceFieldValues('# T\nsupersedes: old.md\n', [change()])).toBeNull();
    expect(replaceFieldValues('---\nsupersedes: old.md\n', [change()])).toBeNull();
    expect(replaceFieldValues('---\n- old.md\n---\n', [change()])).toBeNull();
  });
});
