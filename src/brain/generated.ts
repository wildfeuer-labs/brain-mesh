/** A generated block, from its opening marker to the matching closing one. */
const BLOCK = /<!-- brain-mesh:([a-z-]+) -->[\s\S]*?<!-- \/brain-mesh:\1 -->/g;

/** `text` with every generated block replaced by as many empty lines, so line numbers stay right. */
export function withoutGenerated(text: string): string {
  return text.replace(BLOCK, (m) => '\n'.repeat(m.split('\n').length - 1));
}
