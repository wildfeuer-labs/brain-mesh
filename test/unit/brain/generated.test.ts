import { describe, expect, it } from 'vitest';
import { withoutGenerated } from '../../../src/brain/generated.js';

describe('withoutGenerated', () => {
  it('empties the lines of a block and keeps the line count', () => {
    const text = '# Area\nbefore\n<!-- brain-mesh:index -->\n- [a](a.md)\n- [b](b.md)\n<!-- /brain-mesh:index -->\nafter\n';
    expect(withoutGenerated(text)).toBe('# Area\nbefore\n\n\n\n\nafter\n');
  });

  it('leaves an unclosed block as it is', () => {
    const text = 'before\n<!-- brain-mesh:index -->\n- [a](a.md)\n';
    expect(withoutGenerated(text)).toBe(text);
  });
});
