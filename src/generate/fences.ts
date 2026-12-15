/**
 * 0-based indexes of the lines of closed fenced code blocks (``` or ~~~, fence lines included).
 * An opening fence without a closing one is plain text: otherwise it would hide everything below it,
 * such as a generated block's real markers.
 */
export function fencedLines(text: string): Set<number> {
  return fences(text).fenced;
}

/** `fencedLines`, and whether an opening fence was left without a closing one (the pairing may then be off). */
export function fences(text: string): { fenced: Set<number>; dangling: boolean } {
  const inside = new Set<number>();
  let fence: { char: string; len: number; lines: number[] } | null = null;
  text.split(/\r?\n/).forEach((line, i) => {
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence === null) {
      if (m && !(m[1]![0] === '`' && m[2]!.includes('`'))) fence = { char: m[1]![0]!, len: m[1]!.length, lines: [i] };
      return;
    }
    fence.lines.push(i);
    if (m && m[1]![0] === fence.char && m[1]!.length >= fence.len && m[2]!.trim() === '') {
      for (const n of fence.lines) inside.add(n);
      fence = null;
    }
  });
  return { fenced: inside, dangling: fence !== null };
}
