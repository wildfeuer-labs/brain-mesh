import { readFile, writeFile } from 'node:fs/promises';
import { BY_HAND } from './tools.js';

export interface Attempt { n: number; ok: boolean; failure: string | null; dir: string }
export interface Outcome {
  id: string;
  title: string;
  verdict: 'pass' | 'partial' | 'fail' | 'not run';
  attempts: Attempt[];
  note: string;
  links: string[];
  ms: number;
}
export interface RunInfo {
  version: string; claude: string; gh: string; model: string; init: string; ms: number; deleted: string[]; kept: string[];
}

export function verdictOf(attempts: Attempt[]): 'pass' | 'partial' | 'fail' {
  const passedAt = attempts.findIndex((a) => a.ok);
  if (passedAt === -1) return 'fail';
  return passedAt === 0 ? 'pass' : 'partial';
}

export function reasonLines(o: Outcome): string[] {
  return o.attempts.map((a) => `attempt ${a.n}: ${a.ok ? 'pass' : (a.failure ?? 'failed')}`);
}

function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

function list(label: string, items: string[]): string[] {
  return [`${label}:`, ...(items.length ? items.map((i) => `  ${i}`) : ['  (none)'])];
}

export function reportText(run: RunInfo, outcomes: Outcome[]): string {
  const lines = [
    `brain-mesh scenarios ${run.version}`,
    `Claude Code: ${run.claude}`,
    `gh: ${run.gh}`,
    `Model: ${run.model}`,
    `Total time: ${duration(run.ms)}`,
    `Shielding: ${run.init}`,
    ...list('Deleted repos', run.deleted),
    ...list('Kept repos', run.kept),
    '',
  ];
  for (const o of outcomes) {
    if (o.verdict === 'pass') lines.push(`${o.id}  pass`);
    else if (o.verdict === 'not run') lines.push(`${o.id}  not run${o.note ? `  ${o.note}` : ''}`);
    else {
      const passedAt = o.attempts.find((a) => a.ok)?.n;
      lines.push(`${o.id}  ${o.verdict}${passedAt ? `  (passed on attempt ${passedAt})` : ''}`);
      for (const l of reasonLines(o)) lines.push(`  ${l}`);
      if (o.note) lines.push(`  ${o.note}`);
      const failed = o.attempts.find((a) => !a.ok);
      if (failed && failed.dir !== '') lines.push(`  look at: ${failed.dir}`);
    }
    for (const link of o.links) lines.push(`  ${link}`);
  }
  lines.push('', 'By hand (not run by this script):', ...BY_HAND.map((b: { id: string; what: string }) => `  ${b.id}  ${b.what}`), '');
  return lines.join('\n');
}

const cell = (s: string) => s.replace(/\s*[\r\n]+\s*/g, ' ').replace(/\|/g, '\\|');

export function runLogRows(date: string, version: string, outcomes: Outcome[]): string[] {
  return outcomes.map((o) => {
    const notes =
      o.verdict === 'pass' || o.verdict === 'not run'
        ? o.note
        : [reasonLines(o).join('; '), o.note].filter(Boolean).join(' ');
    return `| ${date} | ${version} | ${o.id} | ${o.verdict} | ${cell(notes)} |`;
  });
}

export async function appendRunLog(file: string, rows: string[]): Promise<void> {
  const lines = (await readFile(file, 'utf8')).split('\n');
  const head = lines.findIndex((l) => l.trim() === '## Run log');
  if (head === -1) throw new Error(`${file} has no "## Run log" section`);
  let i = head + 1;
  while (i < lines.length && !lines[i]?.startsWith('|')) i++;
  if (i === lines.length) throw new Error(`${file} has no table under "## Run log"`);
  while (i < lines.length && lines[i]?.startsWith('|')) i++;
  lines.splice(i, 0, ...rows);
  const text = lines.join('\n');
  await writeFile(file, text.endsWith('\n') ? text : `${text}\n`);
}
