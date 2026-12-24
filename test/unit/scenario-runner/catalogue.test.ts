import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Scenario } from '../../../scenarios/lib/scenario.js';

const IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'M1', 'M2', 'S1', 'S2a', 'S2b', 'S3', 'S4', 'S5', 'T1', 'T2a', 'T2b', 'T2c', 'T3', 'U1', 'R1a', 'R1b', 'R2', 'R3', 'R4', 'R5'];

// scenarios/run.ts starts a run when imported, so it is left out, and so is lib/.
const files = readdirSync(new URL('../../../scenarios/', import.meta.url))
  .filter((f) => f.endsWith('.ts') && f !== 'run.ts')
  .map((f) => f.slice(0, -3));

const load = async (): Promise<Scenario[]> =>
  Promise.all(files.map(async (f) => ((await import(`../../../scenarios/${f}.ts`)) as { default: Scenario }).default));

describe('scenario catalogue', () => {
  it('every scenario module is complete', async () => {
    const all = await load();
    expect(all).toHaveLength(files.length);
    const seen = new Set<string>();
    for (const s of all) {
      expect(s.id, 'id').toBeTruthy();
      expect(seen.has(s.id), `duplicate id ${s.id}`).toBe(false);
      seen.add(s.id);
      expect(s.title, `${s.id} title`).toBeTruthy();
      if (s.agent) {
        expect(s.turns?.length ?? 0, `${s.id} turns`).toBeGreaterThanOrEqual(1);
        for (const [i, t] of (s.turns ?? []).entries()) {
          expect(t.prompt, `${s.id} turn ${i + 1} prompt`).toBeTruthy();
          expect(t.checks.length, `${s.id} turn ${i + 1} checks`).toBeGreaterThanOrEqual(1);
        }
      } else {
        expect(typeof s.steps, `${s.id} steps`).toBe('function');
      }
    }
  });

  it('ids cover the catalogue', async () => {
    const ids = (await load()).map((s) => s.id);
    expect(new Set(ids)).toEqual(new Set(IDS));
    expect(ids).toHaveLength(IDS.length);
  });
});
