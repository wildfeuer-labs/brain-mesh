import { readFile, readdir } from 'node:fs/promises';
import { join, posix } from 'node:path';
import type { AgentSource, SkillSource } from '../render/core.js';
import { agentSource } from '../render/workspace.js';
import { unifiedDiff } from './diff.js';

export interface OverrideChange {
  name: string;
  kind: 'skill' | 'agent';
  /** `changed`: the core copy under `.mesh/` differs from the new core's; `new`: the new core adds it. */
  status: 'changed' | 'new';
  /** Old core copy → new core copy. */
  diff: string;
}

const lf = (s: string) => s.replace(/\r\n/g, '\n');
const readText = (p: string) => readFile(p, 'utf8').catch(() => null);
const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Every file under `dir` as POSIX path → bytes; null when `dir` doesn't exist. */
async function filesUnder(dir: string, rel = ''): Promise<Map<string, Buffer> | null> {
  const entries = await readdir(join(dir, rel), { withFileTypes: true }).catch(() => null);
  if (entries === null) return rel === '' ? null : new Map();
  const out = new Map<string, Buffer>();
  for (const e of entries) {
    const child = rel === '' ? e.name : posix.join(rel, e.name);
    if (e.isDirectory()) for (const [k, v] of (await filesUnder(dir, child))!) out.set(k, v);
    else if (e.isFile()) out.set(child, await readFile(join(dir, child)));
  }
  return out;
}

/**
 * Every local skill or agent that overrides a new core one whose upstream text changed (chunk 11
 * plan, decision 5). The old core copy is the one rendered under `.mesh/`, so call this before
 * the upgrade's render overwrites it. Sorted by kind (agents first), then name.
 */
export async function overrideChanges(
  root: string,
  core: { skills: SkillSource[]; agents: AgentSource[] },
  local: { skills: SkillSource[]; agents: AgentSource[] },
): Promise<OverrideChange[]> {
  const out: OverrideChange[] = [];
  const check = async (name: string, kind: OverrideChange['kind'], rel: string, next: string) => {
    const old = await readText(join(root, ...rel.split('/')));
    if (old !== null && lf(old) === lf(next)) return;
    out.push({ name, kind, status: old === null ? 'new' : 'changed', diff: await unifiedDiff(rel, old, next) });
  };
  const localSkills = new Set(local.skills.map((s) => s.name));
  const localAgents = new Set(local.agents.map((a) => a.name));
  for (const a of core.agents.filter((x) => localAgents.has(x.name))) await check(a.name, 'agent', `.mesh/agents/${a.name}.md`, agentSource(a));
  for (const s of core.skills.filter((x) => localSkills.has(x.name))) {
    // Every file of the skill: SKILL.md compared as LF text, the others byte for byte (as they are rendered).
    const old = await filesUnder(join(root, '.mesh', 'skills', s.name));
    const paths = [...new Set([...s.files.keys(), ...(old?.keys() ?? [])])].sort(byString);
    const diffs: string[] = [];
    for (const f of paths) {
      const a = old?.get(f) ?? null;
      const b = s.files.get(f) ?? null;
      const same = a !== null && b !== null && (f === 'SKILL.md' ? lf(a.toString('utf8')) === lf(b.toString('utf8')) : a.equals(b));
      const diff = same ? '' : await unifiedDiff(`.mesh/skills/${s.name}/${f}`, a?.toString('utf8') ?? null, b?.toString('utf8') ?? null);
      if (diff !== '') diffs.push(diff); // a line-ending-only change has no text diff and is no news to the user
    }
    if (diffs.length > 0) out.push({ name: s.name, kind: 'skill', status: old === null ? 'new' : 'changed', diff: diffs.join('') });
  }
  return out.sort((x, y) => byString(x.kind, y.kind) || byString(x.name, y.name));
}
