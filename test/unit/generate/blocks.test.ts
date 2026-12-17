import { describe, expect, it } from 'vitest';
import { conflictHunks, removeBlock, replaceBlock, stripLinksToConflicts, withEol } from '../../../src/generate/blocks.js';

const O = '<!-- brain-mesh:index -->';
const C = '<!-- /brain-mesh:index -->';

describe('conflictHunks', () => {
  it('finds a two-way hunk', () => {
    const text = 'a\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> b\nz\n';
    expect(conflictHunks(text)).toEqual([{ start: 1, end: 5, sides: [['x'], ['y']] }]);
    expect(conflictHunks(text.replace(/\n/g, '\r\n'))).toEqual([{ start: 1, end: 5, sides: [['x'], ['y']] }]);
  });

  it('finds a diff3 hunk', () =>
    expect(conflictHunks('<<<<<<< HEAD\nx\n||||||| base\nw\n=======\ny\n>>>>>>> b\n')[0]!.sides).toEqual([['x'], ['w'], ['y']]));

  it('unclosed is not a hunk', () => expect(conflictHunks('<<<<<<< HEAD\nx\n')).toEqual([]));
});

describe('replaceBlock', () => {
  it('replaces the block body', () =>
    expect(replaceBlock(`# T\n\n${O}\n- old\n${C}\ntail\n`, 'index', '- new\n', 'append')).toEqual({
      ok: true, text: `# T\n\n${O}\n- new\n${C}\ntail\n`,
    }));

  it('empty body', () => expect(replaceBlock(`${O}\n- old\n${C}\n`, 'index', '', 'append')).toEqual({ ok: true, text: `${O}\n${C}\n` }));

  it('append when no markers', () => {
    expect(replaceBlock('# T\n\ntext\n', 'index', '- a\n', 'append')).toEqual({ ok: true, text: `# T\n\ntext\n\n${O}\n- a\n${C}\n` });
    expect(replaceBlock('# T\n\ntext', 'index', '- a\n', 'append')).toEqual({ ok: true, text: `# T\n\ntext\n\n${O}\n- a\n${C}\n` });
  });

  it('append to an empty file', () => expect(replaceBlock('', 'index', '- a\n', 'append')).toEqual({ ok: true, text: `${O}\n- a\n${C}\n` }));

  it('prepend when no markers', () =>
    expect(replaceBlock('## Mine\n', 'agents', 'B\n', 'prepend')).toEqual({
      ok: true, text: '<!-- brain-mesh:agents -->\nB\n<!-- /brain-mesh:agents -->\n\n## Mine\n',
    }));

  it('prepend to an empty file', () =>
    expect(replaceBlock('', 'agents', 'B\n', 'prepend')).toEqual({ ok: true, text: '<!-- brain-mesh:agents -->\nB\n<!-- /brain-mesh:agents -->\n' }));

  it('heals a conflict inside the block', () => {
    const r = replaceBlock(`${O}\n- a\n<<<<<<< HEAD\n- b\n=======\n- c\n>>>>>>> x\n${C}\n`, 'index', '- a\n- b\n- c\n', 'append');
    expect(r).toEqual({ ok: true, text: `${O}\n- a\n- b\n- c\n${C}\n` });
  });

  it('heals duplicated markers from both sides', () => {
    const r = replaceBlock(`# T\n<<<<<<< HEAD\n${O}\n- a\n${C}\n=======\n${O}\n- b\n${C}\n>>>>>>> x\n`, 'index', '- a\n- b\n', 'append');
    expect(r).toEqual({ ok: true, text: `# T\n${O}\n- a\n- b\n${C}\n` });
  });

  it('refuses a straddling hunk', () =>
    expect(replaceBlock(`${O}\n- a\n<<<<<<< HEAD\n- b\n${C}\ncurated\n=======\n- c\n${C}\nother\n>>>>>>> x\n`, 'index', '', 'append').ok).toBe(false));

  it('refuses close before open', () => expect(replaceBlock(`${C}\n${O}\n`, 'index', '', 'append').ok).toBe(false));

  it('refuses an open without a close', () => expect(replaceBlock(`${O}\n- a\n`, 'index', '', 'append').ok).toBe(false));

  it('refuses a second block (it would swallow the text between)', () =>
    expect(replaceBlock(`${O}\n${C}\nx\n${O}\n${C}\n`, 'index', '', 'append').ok).toBe(false));

  it('refuses a conflict side that adds curated text next to a block', () =>
    expect(replaceBlock(`# T\n<<<<<<< HEAD\n${O}\n- a\n${C}\n=======\nnotes by hand\n>>>>>>> x\n`, 'index', '', 'append').ok).toBe(false));

  it('a conflict outside the block is kept', () => {
    const above = '<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> x\n';
    expect(replaceBlock(`${above}${O}\n- a\n${C}\n`, 'index', '- b\n', 'append')).toEqual({ ok: true, text: `${above}${O}\n- b\n${C}\n` });
  });

  it('keeps CRLF input CRLF', () =>
    expect(replaceBlock(`# T\r\n${O}\r\n- a\r\n${C}\r\n`, 'index', '- b\n', 'append')).toEqual({ ok: true, text: `# T\r\n${O}\r\n- b\r\n${C}\r\n` }));

  it('an existing block keeps its own line ending in a mixed file', () =>
    expect(replaceBlock(`a\r\n${O}\n- a\n${C}\n`, 'index', '- b\n', 'append')).toEqual({ ok: true, text: `a\r\n${O}\n- b\n${C}\n` }));
});

describe('stripLinksToConflicts', () => {
  it('keeps one links_to line where the hunk was', () =>
    expect(stripLinksToConflicts('id: x\n<<<<<<< HEAD\nlinks_to: [a]\n=======\nlinks_to: [b]\n>>>>>>> y\nname: n\n')).toBe('id: x\nlinks_to: [a]\nname: n\n'));

  it('keeps the line of a hunk at the end of the file', () =>
    expect(stripLinksToConflicts('id: x\n<<<<<<< HEAD\nlinks_to: [a]\n=======\nlinks_to: [b]\n>>>>>>> y\n')).toBe('id: x\nlinks_to: [a]\n'));

  it('takes the side that has a line when the other is empty', () =>
    expect(stripLinksToConflicts('id: x\n<<<<<<< HEAD\n=======\nlinks_to: [b]\n>>>>>>> y\nname: n\n')).toBe('id: x\nlinks_to: [b]\nname: n\n'));

  it('keeps the one-sided line', () =>
    expect(stripLinksToConflicts('id: x\n<<<<<<< HEAD\nlinks_to: [a]\n=======\n>>>>>>> y\nname: n\n')).toBe('id: x\nlinks_to: [a]\nname: n\n'));

  it('removes a hunk whose sides are all empty', () =>
    expect(stripLinksToConflicts('id: x\n<<<<<<< HEAD\n=======\n>>>>>>> y\nname: n\n')).toBe('id: x\nname: n\n'));

  it('a CRLF file keeps its line endings and key position', () =>
    expect(stripLinksToConflicts('id: x\r\n<<<<<<< HEAD\r\nlinks_to: [a]\r\n=======\r\nlinks_to: [b]\r\n>>>>>>> y\r\nname: n\r\n')).toBe('id: x\r\nlinks_to: [a]\r\nname: n\r\n'));

  it('keeps other hunks', () => {
    const text = 'id: x\n<<<<<<< HEAD\nowner: "@a"\n=======\nowner: "@b"\n>>>>>>> y\n';
    expect(stripLinksToConflicts(text)).toBe(text);
  });
});

describe('withEol', () => {
  it('converts to CRLF when current uses it', () => expect(withEol('a\nb\n', 'x\r\n')).toBe('a\r\nb\r\n'));
  it('keeps LF otherwise', () => {
    expect(withEol('a\n', null)).toBe('a\n');
    expect(withEol('a\n', 'x\n')).toBe('a\n');
  });
});

describe('replaceBlock hash style', () => {
  it('appends hash markers', () =>
    expect(replaceBlock('a\n', 'managed', 'x\n', 'append', 'hash')).toEqual({
      ok: true,
      text: 'a\n\n# brain-mesh:managed\nx\n# /brain-mesh:managed\n',
    }));
  it('replaces an existing hash block', () =>
    expect(replaceBlock('a\n\n# brain-mesh:managed\nold\n# /brain-mesh:managed\nb\n', 'managed', 'new\n', 'append', 'hash')).toEqual({
      ok: true,
      text: 'a\n\n# brain-mesh:managed\nnew\n# /brain-mesh:managed\nb\n',
    }));
});

describe('replaceBlock and code fences', () => {
  const F = '```';
  it('ignores block markers inside a closed fence', () => {
    const t = `# Notes\n\n${F}\n${O}\nmy example\n${C}\n${F}\n`;
    expect(replaceBlock(t, 'index', 'GEN\n', 'append')).toEqual({ ok: true, text: `${t}\n${O}\nGEN\n${C}\n` });
  });

  it('replaces the real block when a fenced example precedes it', () => {
    const fenced = `${F}\n${O}\nmy example\n${C}\n${F}\n`;
    expect(replaceBlock(`${fenced}\n${O}\nOLD\n${C}\n`, 'index', 'GEN\n', 'append')).toEqual({ ok: true, text: `${fenced}\n${O}\nGEN\n${C}\n` });
  });

  it('an unclosed fence does not hide the real block', () => {
    const r = replaceBlock(`${F}\nx\n${O}\nOLD\n${C}\n`, 'index', 'GEN\n', 'append');
    expect(r).toEqual({ ok: true, text: `${F}\nx\n${O}\nGEN\n${C}\n` });
    expect(replaceBlock((r as { text: string }).text, 'index', 'GEN\n', 'append')).toEqual(r);
  });

  it('a stray fence paired with a later code block does not duplicate the block', () => {
    const t = `${F}\nstray\n${O}\nOLD\n${C}\n\n${F}\ncode\n${F}\n`;
    expect(replaceBlock(t, 'index', 'GEN\n', 'append')).toEqual({ ok: true, text: t.replace('OLD', 'GEN') });
  });

  it('a stray fence above a block that holds its own fences still finds the block', () => {
    const T = '<!-- brain-mesh:types -->';
    const TC = '<!-- /brain-mesh:types -->';
    const t = `# A\n${F}\nstray\n\n${T}\n${F}yaml\nx: 1\n${F}\n${TC}\n`;
    expect(replaceBlock(t, 'types', 'new\n', 'append')).toEqual({ ok: true, text: `# A\n${F}\nstray\n\n${T}\nnew\n${TC}\n` });
  });

  it('hash style ignores fences', () =>
    expect(replaceBlock(`${F}\n# brain-mesh:managed\nold\n# /brain-mesh:managed\n${F}\n`, 'managed', 'new\n', 'append', 'hash')).toEqual({
      ok: true,
      text: `${F}\n# brain-mesh:managed\nnew\n# /brain-mesh:managed\n${F}\n`,
    }));
});

describe('line endings per line', () => {
  it('keeps the ending of each curated line', () =>
    expect(replaceBlock(`a\r\nb\n${O}\nOLD\n${C}\nc\n`, 'index', 'GEN\n', 'append')).toEqual({
      ok: true,
      text: `a\r\nb\n${O}\nGEN\n${C}\nc\n`,
    }));

  it('a new block takes the file\'s first line ending', () =>
    expect(replaceBlock('a\r\nb\n', 'index', 'GEN\n', 'append')).toEqual({ ok: true, text: `a\r\nb\n\r\n${O}\r\nGEN\r\n${C}\r\n` }));

  it('withEol leaves a mixed file alone', () => {
    expect(withEol('a\nb\n', 'a\r\nb\n')).toBe('a\nb\n');
    expect(withEol('a\nb\n', 'a\r\nb\r\n')).toBe('a\r\nb\r\n');
  });
});

describe('removeBlock', () => {
  const T_OPEN = '<!-- brain-mesh:types -->';
  const T_CLOSE = '<!-- /brain-mesh:types -->';
  it('leaves text without the block alone', () => expect(removeBlock('a\n', 'types')).toEqual({ ok: true, text: 'a\n' }));
  it('undoes an append', () => {
    const added = replaceBlock('a\nb\n', 'types', 'x\n', 'append');
    expect(added.ok && removeBlock(added.text, 'types')).toEqual({ ok: true, text: 'a\nb\n' });
  });
  it('undoes an append in a CRLF file', () => {
    const added = replaceBlock('a\r\nb\r\n', 'types', 'x\n', 'append');
    expect(added.ok && removeBlock(added.text, 'types')).toEqual({ ok: true, text: 'a\r\nb\r\n' });
  });
  it('removes a block that is the whole file', () => expect(removeBlock(`${T_OPEN}\nx\n${T_CLOSE}\n`, 'types')).toEqual({ ok: true, text: '' }));
  it('keeps the other blocks', () => {
    const text = `${O}\ni\n${C}\n\n${T_OPEN}\nx\n${T_CLOSE}\n`;
    expect(removeBlock(text, 'types')).toEqual({ ok: true, text: `${O}\ni\n${C}\n` });
  });
  it('refuses when a conflict hunk crosses the block', () => {
    const text = `a\n\n${T_OPEN}\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> b\n`;
    expect(removeBlock(text, 'types').ok).toBe(false);
  });
});
