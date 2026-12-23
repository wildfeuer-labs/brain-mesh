import { describe, expect, it } from 'vitest';
import { cycleGroups, shortestCycle } from '../../../src/relations/cycles.js';

/** `'a>b'` is an edge from `a` to `b`. */
const edges = (...pairs: string[]) => pairs.map((pair) => {
  const [from, to] = pair.split('>') as [string, string];
  return { from, to };
});

/** `n0000 → n0001 → …`, padded so that path order is chain order. */
const chain = (length: number) => {
  const id = (i: number) => `n${String(i).padStart(4, '0')}`;
  return Array.from({ length: length - 1 }, (_, i) => ({ from: id(i), to: id(i + 1) }));
};

describe('cycleGroups', () => {
  it('finds two notes that point to each other', () => {
    expect(cycleGroups(edges('b>a', 'a>b'))).toEqual([['a', 'b']]);
  });

  it('keeps separate cycles apart, sorted by their first node', () => {
    expect(cycleGroups(edges('d>c', 'c>d', 'b>c', 'b>a', 'a>b'))).toEqual([['a', 'b'], ['c', 'd']]);
  });

  it('a diamond is no cycle', () => {
    expect(cycleGroups(edges('a>b', 'a>c', 'b>d', 'c>d'))).toEqual([]);
  });

  it('a self edge is no group', () => {
    expect(cycleGroups(edges('a>a'))).toEqual([]);
  });

  it('a chain of 5,000 nodes has no cycle', () => {
    expect(cycleGroups(chain(5000))).toEqual([]);
  });

  it('a ring of 5,000 nodes is one group, and its shortest cycle goes all the way round', () => {
    const ring = [...chain(5000), { from: 'n4999', to: 'n0000' }];
    const groups = cycleGroups(ring);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(5000);
    const cycle = shortestCycle(ring, 'n0000');
    expect(cycle).toHaveLength(5001);
    expect([cycle[0], cycle[1], cycle.at(-1)]).toEqual(['n0000', 'n0001', 'n0000']);
  });
});

describe('shortestCycle', () => {
  it('starts and ends with the given node', () => {
    expect(shortestCycle(edges('a>b', 'b>a'), 'b')).toEqual(['b', 'a', 'b']);
  });

  it('takes the shortcut', () => {
    expect(shortestCycle(edges('a>b', 'b>c', 'c>a', 'a>c'), 'a')).toEqual(['a', 'c', 'a']);
  });

  it('of two cycles of the same length takes the one first in path order', () => {
    expect(shortestCycle(edges('a>c', 'c>a', 'a>b', 'b>a'), 'a')).toEqual(['a', 'b', 'a']);
  });
});
