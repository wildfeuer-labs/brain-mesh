import { posix } from 'node:path';

export interface NoteHead {
  title: string;
  type: string | null;
  summary: string | null;
}

/** A fenced code block (``` or ~~~), up to its closing fence or the end of the text. */
const FENCE = /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1[ \t]*$|(?![\s\S]))/gm;
const blank = (m: string) => m.replace(/[^\n]/g, '');

/** What a note is listed by. `body` is its text without frontmatter and generated blocks. */
export function noteHead(path: string, body: string, frontmatter: Record<string, unknown> | null): NoteHead {
  // A closing run of # needs a space before it (CommonMark), so `# Use C#` keeps its #; fenced lines are no heading.
  const heading = /^#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/m.exec(body.replace(FENCE, blank));
  const title = heading ? heading[1]!.trim() : posix.basename(path, '.md');
  const rawSummary = frontmatter?.summary;
  const summary = typeof rawSummary === 'string' ? rawSummary : null;
  const rawType = frontmatter?.type;
  const type = typeof rawType === 'string' ? rawType : null;
  return { title, type, summary };
}
