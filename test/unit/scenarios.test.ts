import { cp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../../src/workspace/create.js';
import { run } from '../helpers/cli.js';
import { FIXTURES_DIR, tempDir } from '../helpers/fixtures.js';
import { isolateGit } from '../helpers/git-env.js';
import { initWorkspace } from '../helpers/remotes.js';
import { BY_HAND } from '../../scenarios/lib/tools.js';

const CHECKLIST = new URL('../../docs/scenarios.md', import.meta.url);

describe('personal scenarios', () => {
  it('seed notes pass doctor in a new workspace', async () => {
    const root = await tempDir('bm scenario ');
    await createWorkspace(root, { user: 'octo-user', pin: '0.4.2' });
    await cp(join(FIXTURES_DIR, 'scenarios', 'personal'), join(root, 'brains', 'personal'), { recursive: true });
    const r = await run(['doctor', '--fix', '--json'], root);
    expect(r.json().data.findings).toEqual([]);
    expect(r.code).toBe(0);
  });

  it('recipe seed passes doctor', async () => {
    const root = await tempDir('bm scenario ');
    await createWorkspace(root, { user: 'octo-user', pin: '0.4.2' });
    for (const seed of ['personal', 'recipe']) {
      await cp(join(FIXTURES_DIR, 'scenarios', seed), join(root, 'brains', 'personal'), { recursive: true });
    }
    const r = await run(['doctor', '--fix', '--json'], root);
    expect(r.json().data.findings).toEqual([]);
    expect(r.code).toBe(0);
  });

  it('every by-hand item has a section', async () => {
    const text = await readFile(CHECKLIST, 'utf8');
    const sections = text.split(/^### /m).slice(1);
    for (const { id } of BY_HAND) {
      const s = sections.find((x) => x.split(/\s/)[0] === id);
      expect(s, `### ${id}`).toBeDefined();
      expect(s, id).toContain('**Pass when:**');
    }
    expect(text).toContain('## Run log');
  });
});

describe('shared scenarios', () => {
  it('shared seed passes doctor', async () => {
    await isolateGit();
    const { root } = await initWorkspace();
    for (const id of ['brain-sandbox', 'brain-handbook']) {
      const made = await run(['brain', 'new', id, '--description', `The ${id} scenario brain.`, '--json'], root);
      expect(made.code, made.out).toBe(0);
      await cp(join(FIXTURES_DIR, 'scenarios', 'shared', id), join(root, 'brains', id), { recursive: true });
      const r = await run(['doctor', id, '--fix', '--json'], root);
      expect(r.json().data.findings, id).toEqual([]);
      expect(r.code, id).toBe(0);
    }
  });
});
