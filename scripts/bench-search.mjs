#!/usr/bin/env node
// Times `search`, `doctor` and `related` on a generated personal brain (ADR 0006).
// Usage: npm run build && node scripts/bench-search.mjs [notes=5000] [runs=3]
// Not run in CI. Revisit ADR 0006 when `search` on the default brain exceeds 2 s.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const notes = Number(process.argv[2] ?? 5000);
const runs = Number(process.argv[3] ?? 3);
const cli = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js');
const root = mkdtempSync(join(tmpdir(), 'brain-mesh-bench-'));

// Deterministic pseudo-random words, so every run builds the same brain.
const words = 'cache runner deploy chicken garlic onion pipeline budget flight hotel paris tokyo sauce oven review decision team build'.split(' ');
let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = () => words[Math.floor(rand() * words.length)];

try {
  writeFileSync(join(root, 'mesh.yaml'), 'version: 1\nbrain_mesh: 0.0.0\nuser: bench-user\nmounts: []\n');
  const brain = join(root, 'brains', 'personal');
  mkdirSync(brain, { recursive: true });
  writeFileSync(
    join(brain, 'brain.yaml'),
    'id: personal\nname: Bench User\ntype: personal\ndescription: Generated benchmark brain.\nschema: 1\nowner: "@bench-user"\npolicies:\n  people: none\n',
  );
  const areas = ['work', 'cooking', 'travel'];
  for (const a of areas) mkdirSync(join(brain, 'areas', a), { recursive: true });
  for (let i = 0; i < notes; i++) {
    const body = Array.from({ length: 40 }, () => Array.from({ length: 12 }, pick).join(' ')).join('\n');
    writeFileSync(
      join(brain, 'areas', areas[i % 3], `note-${i}.md`),
      `---\ntype: note\nsummary: Note ${i} about ${pick()} and ${pick()}\nupdated: 2026-12-01\n---\n# Note ${i}\n\n${body}\n`,
    );
  }

  const time = (args) => {
    const ms = [];
    for (let r = 0; r < runs; r++) {
      const start = process.hrtime.bigint();
      try {
        execFileSync(process.execPath, [cli, ...args], { cwd: root, stdio: 'ignore' });
      } catch (err) {
        // doctor exits non-zero on findings; only the time matters here. Any other failure would time the wrong thing.
        if (args[0] !== 'doctor') throw err;
      }
      ms.push(Number(process.hrtime.bigint() - start) / 1e6);
    }
    return Math.round(ms.sort((a, b) => a - b)[Math.floor(ms.length / 2)]);
  };

  console.log(`brain: ${notes} notes, median of ${runs} runs`);
  console.log(`node startup (--version): ${time(['--version'])} ms`);
  console.log(`search "cache runner":    ${time(['search', 'cache runner', '--json'])} ms`);
  console.log(`doctor:                   ${time(['doctor', '--json'])} ms`);
  const note = 'brains/personal/areas/work/note-0.md';
  console.log(`related:                  ${time(['related', note, '--json'])} ms`);
  console.log(`related --rel supersedes: ${time(['related', note, '--rel', 'supersedes', '--json'])} ms`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
