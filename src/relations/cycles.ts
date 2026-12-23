/** Cycles in a directed graph. Every walk is iterative: a chain of notes can be thousands long. */

interface Edge {
  from: string;
  to: string;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Each node's targets, in path order. */
function neighbours(edges: readonly Edge[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const { from, to } of edges) {
    const list = map.get(from);
    if (list === undefined) map.set(from, [to]);
    else list.push(to);
  }
  for (const list of map.values()) list.sort(compare);
  return map;
}

/** The strongly connected components of two or more nodes (Tarjan), each sorted, the groups sorted by first node. */
export function cycleGroups(edges: readonly Edge[]): string[][] {
  const next = neighbours(edges);
  /** The order in which the walk reached each node. */
  const index = new Map<string, number>();
  /** The lowest index reachable from each node. */
  const low = new Map<string, number>();
  /** Nodes not yet assigned to a component. */
  const open: string[] = [];
  const isOpen = new Set<string>();
  const groups: string[][] = [];
  /** The call stack of the recursive form: a node and how many of its targets are done. */
  const stack: { node: string; done: number }[] = [];

  const enter = (node: string) => {
    low.set(node, index.size);
    index.set(node, index.size);
    open.push(node);
    isOpen.add(node);
    stack.push({ node, done: 0 });
  };
  const lower = (node: string, value: number) => {
    if (value < low.get(node)!) low.set(node, value);
  };

  for (const root of next.keys()) {
    if (index.has(root)) continue;
    enter(root);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!;
      const to = next.get(frame.node)?.[frame.done++];
      if (to !== undefined) {
        if (!index.has(to)) enter(to);
        else if (isOpen.has(to)) lower(frame.node, index.get(to)!);
        continue;
      }
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent !== undefined) lower(parent.node, low.get(frame.node)!);
      if (low.get(frame.node) !== index.get(frame.node)) continue;
      const group: string[] = [];
      let member: string;
      do {
        member = open.pop()!;
        isOpen.delete(member);
        group.push(member);
      } while (member !== frame.node);
      if (group.length > 1) groups.push(group.sort(compare));
    }
  }
  return groups.sort((a, b) => compare(a[0]!, b[0]!));
}

/** The shortest cycle through `start` (breadth-first, targets in path order), starting and ending with it; empty when there is none. */
export function shortestCycle(edges: readonly Edge[], start: string): string[] {
  const next = neighbours(edges);
  /** The node each node was first reached from. */
  const parent = new Map<string, string>();
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const node = queue[head]!;
    for (const to of next.get(node) ?? []) {
      if (to === start) {
        const back = [start];
        for (let at = node; at !== start; at = parent.get(at)!) back.push(at);
        back.push(start);
        return back.reverse();
      }
      if (parent.has(to)) continue;
      parent.set(to, node);
      queue.push(to);
    }
  }
  return [];
}
