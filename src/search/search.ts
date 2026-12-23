import { splitFrontmatter } from '../brain/frontmatter.js';
import { withoutGenerated } from '../brain/generated.js';
import { noteHead } from '../brain/head.js';
import { searchable } from '../brain/searchable.js';
import { CliError, ErrorCode, ExitCode, type Warning } from '../output.js';
import { successorGaps, workspaceGaps } from '../relations/gaps.js';
import { supersededBy } from '../relations/superseded.js';
import { unreadRelations } from '../relations/unread.js';
import type { BrainModel, NoteModel, WorkspaceModel } from '../workspace/load.js';
import { selectBrains } from '../workspace/select.js';

export interface SearchHit {
  brain: string;
  /** Workspace-relative POSIX path. */
  path: string;
  title: string;
  type: string | null;
  summary: string | null;
  /** The notes that supersede this one directly, workspace-relative and sorted; empty when it is current. */
  superseded_by: string[];
  match: 'summary' | 'text';
  /** Total occurrences of all terms in title, summary and body. */
  hits: number;
  /** 1-based file line of the first body line holding a term; null when none does. */
  line: number | null;
  snippet: string | null;
}

export interface SearchData {
  query: string;
  terms: string[];
  /** Ids of the brains searched, in search order. */
  brains: string[];
  hits: SearchHit[];
  /** Every match, also those cut by the limit. */
  total: number;
}

const SNIPPET_MAX = 200;
/** NFC, lower case, and `ß` as `ss`, so `Straße` and `STRASSE` find each other (chunk 13). */
const norm = (s: string) => s.normalize('NFC').toLowerCase().replace(/ß/g, 'ss');
const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Lower-cased NFC words of `query`; punctuation and spaces separate them. */
export function queryTerms(query: string): string[] {
  return norm(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t !== '');
}

/** Matches `term` at the start of a word, so `ci` finds "CI/CD" but not "decision" (terms are letters and digits only). */
const wordStart = (term: string) => new RegExp(`(?<![\\p{L}\\p{N}])${term}`, 'gu');
const has = (haystack: string, re: RegExp) => {
  re.lastIndex = 0;
  return re.test(haystack);
};
const count = (haystack: string, re: RegExp) => haystack.match(re)?.length ?? 0;

function score(brain: BrainModel, n: NoteModel, terms: RegExp[], superseded: ReturnType<typeof supersededBy>): SearchHit | null {
  const split = splitFrontmatter(n.text);
  const body = withoutGenerated(split.body);
  const { title, type, summary } = noteHead(n.path, body, n.frontmatter);

  const head = norm(`${title}\n${summary ?? ''}`);
  const lowBody = norm(body);
  if (!terms.every((t) => has(head, t) || has(lowBody, t))) return null;
  const match = terms.every((t) => has(head, t)) ? 'summary' : 'text';
  const hits = terms.reduce((sum, t) => sum + count(head, t) + count(lowBody, t), 0);

  let line: number | null = null;
  let snippet: string | null = null;
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = norm(lines[i]!);
    if (terms.some((t) => has(l, t))) {
      line = split.bodyStartLine + i;
      snippet = lines[i]!.trim().slice(0, SNIPPET_MAX);
      break;
    }
  }
  const path = `${brain.dir}/${n.path}`;
  const superseded_by = [...(superseded.get(path) ?? [])];
  return { brain: brain.id, path, title, type, summary, superseded_by, match, hits, line, snippet };
}

/**
 * Deterministic search across the loaded brains: every term must occur; matches in title and
 * summary rank before full-text matches, then current notes before superseded ones, then by hit count,
 * brain order and path. A successor counts in every loaded brain, also outside `o.brains`.
 */
export function searchWorkspace(
  ws: WorkspaceModel,
  query: string,
  o: { brains?: string[]; limit?: number } = {},
): { data: SearchData; warnings: Warning[] } {
  const terms = queryTerms(query);
  if (terms.length === 0) throw new CliError(ErrorCode.Usage, 'the query has no words', ExitCode.Usage);
  const { brains, warnings } = selectBrains(ws, o.brains);

  const order = new Map(brains.map((b, i) => [b.id, i]));
  const patterns = terms.map(wordStart);
  const superseded = supersededBy(ws);
  const all: SearchHit[] = [];
  for (const b of brains) {
    for (const n of b.notes) {
      if (!searchable(n.path)) continue;
      const hit = score(b, n, patterns, superseded);
      if (hit !== null) all.push(hit);
    }
  }
  all.sort(
    (x, y) =>
      (x.match === y.match ? 0 : x.match === 'summary' ? -1 : 1) ||
      Number(x.superseded_by.length > 0) - Number(y.superseded_by.length > 0) ||
      y.hits - x.hits ||
      order.get(x.brain)! - order.get(y.brain)! ||
      byString(x.path, y.path),
  );
  // Without a hit there is nothing to call current, so a successor that wasn't seen doesn't matter.
  const unseen =
    all.length === 0 ? [] : [...(o.brains === undefined ? [] : successorGaps(ws, o.brains)), ...unreadRelations(ws, ws.brains, 'supersedes', { coreOnly: true })];
  const limit = o.limit ?? 20;
  return {
    data: { query, terms, brains: brains.map((b) => b.id), hits: all.slice(0, limit), total: all.length },
    warnings: [...warnings, ...workspaceGaps(ws, o.brains), ...unseen],
  };
}
