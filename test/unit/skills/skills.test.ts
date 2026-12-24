import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { splitFrontmatter } from '../../../src/brain/frontmatter.js';
import { defaultCommands } from '../../../src/commands/index.js';
import { packageCore, readSkills } from '../../../src/render/core.js';
import { createWorkspace } from '../../../src/workspace/create.js';
import { read } from '../../helpers/cli.js';
import { cliCallError } from '../../helpers/cli-lint.js';
import { tempDir } from '../../helpers/fixtures.js';

const NAMES = ['ask', 'capture', 'contribute', 'define-type', 'ingest'];

const skill = (name: string) => readFile(join(packageCore().skillsDir, name, 'SKILL.md'), 'utf8');
const frontmatter = async (name: string) => parse(splitFrontmatter(await skill(name)).yaml ?? '') as Record<string, unknown>;

describe('core skills', () => {
  it('the core ships capture, ingest, ask, contribute and define-type', async () => {
    const r = await readSkills(packageCore().skillsDir, 'core');
    expect(r.problems).toEqual([]);
    expect(r.skills.map((s) => s.name)).toEqual(NAMES);
  });

  it('descriptions say when to use the skill', async () => {
    for (const n of NAMES) {
      const d = (await frontmatter(n)).description as string;
      expect(d.length, n).toBeLessThanOrEqual(1024);
      expect(d, n).toContain('Use when');
    }
  });

  it('every CLI call in a skill names a real command', async () => {
    const commands = new Set(defaultCommands.map((c) => c.name));
    const seconds = [...new Set(defaultCommands.filter((c) => c.name.includes(' ')).map((c) => c.name.split(' ')[1]!))];
    const callRe = new RegExp(`\\{\\{cli\\}\\} ([a-z-]+(?: (?:${seconds.join('|')}))?)`, 'g');
    for (const n of NAMES) {
      const text = await skill(n);
      const calls = [...text.matchAll(callRe)];
      expect(calls.length, n).toBeGreaterThan(0);
      for (const c of calls) expect(commands, `${n}: ${c[0]}`).toContain(c[1]);
      for (const line of text.split('\n').filter((l) => l.includes('{{cli}} '))) expect(line, n).toContain('--json');
    }
  });

  it('every CLI call in a skill parses with the command\'s real options and arguments', async () => {
    expect(cliCallError('search "x" --brains personal --json')).toMatch(/unknown option/);
    expect(cliCallError('commit "x" --json')).toMatch(/-m/);
    for (const n of NAMES) {
      for (const [, call] of (await skill(n)).matchAll(/`\{\{cli\}\} ([^`]+)`/g)) {
        expect(cliCallError(call!), `${n}: ${call}`).toBeNull();
      }
    }
  });

  it('capture commits, ingest checks and commits, ask searches', async () => {
    expect(await skill('capture')).toContain('{{cli}} commit');
    const ingest = await skill('ingest');
    for (const s of ['{{cli}} search', '{{cli}} doctor personal --fix --json', '{{cli}} commit']) expect(ingest).toContain(s);
    const ask = await skill('ask');
    expect(ask).toContain('{{cli}} search');
    expect(ask).not.toContain('{{cli}} commit');
  });

  it('ingest removes the inbox item as a plain file and leaves staging to commit', async () => {
    const ingest = await skill('ingest');
    expect(ingest).toContain('`rm <path>` in a POSIX shell');
    expect(ingest).toContain('not `git rm`');
    expect(ingest).toContain('`mv <path> <target>`');
  });

  it('ingest moves or deletes the inbox item before doctor checks the brain', async () => {
    const ingest = await skill('ingest');
    expect(ingest.indexOf('Delete the inbox item')).toBeGreaterThan(-1);
    expect(ingest.indexOf('Delete the inbox item')).toBeLessThan(ingest.indexOf('{{cli}} doctor personal'));
    expect(ingest.indexOf('{{cli}} doctor personal')).toBeLessThan(ingest.indexOf('{{cli}} commit'));
  });

  it('ingest lists only markdown inbox items', async () => {
    expect(await skill('ingest')).toContain('the `.md` files in `brains/personal/inbox/`');
  });

  it('search guidance asks for a few words and a retry with fewer', async () => {
    for (const n of ['ask', 'ingest']) expect(await skill(n), n).toContain('2–4 distinctive words');
  });

  it('rendered for Claude with the pin filled', async () => {
    const root = await tempDir('bm skills ');
    await createWorkspace(root, { user: 'octo-user', pin: '0.4.2' });
    const text = await read(root, '.claude/skills/ask/SKILL.md');
    expect(text).toContain('npx -y brain-mesh-ai-workspace@0.4.2 search');
    expect(text).not.toContain('{{');
    for (const n of NAMES) expect(await read(root, `.github/skills/${n}/SKILL.md`)).not.toContain('{{');
  });

  it('define-type updates the clone after a merged schema upgrade with sync', async () =>
    expect(await skill('define-type')).toContain('`{{cli}} sync --json`'));

  it('contribute follows 5.6 and 7.2', async () => {
    const text = await skill('contribute');
    for (const s of [
      '`{{cli}} mounts --json`',
      '`{{cli}} doctor <id> --fix --json`',
      '`{{cli}} commit <id> --dry-run -m "<title>" --json`',
      '`{{cli}} commit <id> -m "<title>" --body "<why>" --json`',
      'people-policy-reviewer',
      'override',
      'read',
      'E_SYNC_CONFLICT',
      'E_DOCTOR_ERRORS',
    ]) {
      expect(text, s).toContain(s);
    }
  });

  it('only a false positive can be overridden', async () => {
    const text = await skill('contribute');
    expect(text).toContain('Only a flag the user calls a false positive can be overridden');
    expect(text).not.toContain('keep it with a reason');
  });

  it('ingest can contribute', async () => {
    const text = await skill('ingest');
    for (const s of ['`contribute` skill', '{{cli}} mounts --json', 'PR URL', '`read`']) expect(text, s).toContain(s);
  });

  it('ask routes with mounts', async () => {
    expect(await skill('ask')).toContain('{{cli}} mounts --json');
  });

  it('ask offers registered brains when nothing answers', async () => {
    const text = await skill('ask');
    const section = text.slice(text.indexOf('## 6. No answer'));
    for (const s of ['{{cli}} registry list --json', 'E_NO_REGISTRY', '{{cli}} mount <id> --mode read --json', 'out_of_scope']) expect(section, s).toContain(s);
    // The whole list first: the word filter needs every word, so a key-word lookup misses brains that fit.
    expect(section).not.toMatch(/registry list --json <[^>]*words/);
  });

  it('ask points to the workspace rule for the links_to offer without splitting the no-answer flow', async () => {
    const text = await skill('ask');
    const section = text.slice(text.indexOf('## 6. No answer'));
    expect(section).toContain('follow the workspace rule for `data.linked`');
    // The registry paragraph flows straight into the plain no-answer reply.
    expect(section).toMatch(/go on without mentioning the registry\.\n\nOtherwise say plainly/);
  });

  it('ask follows relations between search and answer', async () => {
    const text = await skill('ask');
    const follow = text.slice(text.indexOf('## 4. Follow'), text.indexOf('## 5. Answer'));
    for (const s of [
      '`{{cli}} related <note-path> --rel supersedes --depth 3 --json`',
      '`{{cli}} related <note-path> --json`',
      'superseded_by', '`direction: "in"`', 'data.more', '`depends_on`', '`applies_to`', 'unmounted', 'more than one note', 'circle', 'incomplete',
    ]) expect(follow, s).toContain(s);
  });

  it('ask ranks supersedes above updated', async () => {
    const text = await skill('ask');
    const answer = text.slice(text.indexOf('## 5. Answer'), text.indexOf('## 6. No answer'));
    expect(answer).toContain('whatever its `updated` says');
    expect(answer).toContain('When two current notes disagree');
  });

  it('ingest proposes relations with a reason, only from schema 3', async () => {
    const text = await skill('ingest');
    const propose = text.slice(text.indexOf('## 4. Propose'), text.indexOf('## 5. Write'));
    for (const s of ['`supersedes`', '`depends_on`', '`applies_to`', '`part_of`', 'one-line reason', '`schema: 3`', 'stays word for word', 'or a decision that replaces a recorded one', 'No relation is the normal case']) {
      expect(propose, s).toContain(s);
    }
  });

  it('contribute proposes relations unless ingest did', async () => {
    const text = await skill('contribute');
    const step2 = text.slice(text.indexOf('## 2. '), text.indexOf('## 3. '));
    for (const s of ['`{{cli}} search "<key terms>" --brain <id> --json`', 'one-line reason', 'schema 3', 'Skip this when the `ingest` skill']) {
      expect(step2, s).toContain(s);
    }
  });

  it('define-type offers the core relations before a links field', async () => {
    const text = await skill('define-type');
    for (const s of ['`links`', '`supersedes`', '`depends_on`', '`applies_to`', '`part_of`', 'without declaring them', 'needs schema 3']) expect(text, s).toContain(s);
    expect(text).not.toMatch(/on schema 2\b(?! or higher)/);
  });

  it('ask tells a circle and an unsettled chain from a settled one', async () => {
    const text = await skill('ask');
    for (const s of ['`path` replaces `via`', '`via` replaces `path`', 'that no entry says is replaced', 'If none is left, the notes replace each other in a circle']) expect(text, s).toContain(s);
  });

  it('ask counts only notes that lead to X as affected, and not replaced ones', async () => {
    const text = await skill('ask');
    for (const s of ['`{{cli}} related <note-path> --depth 2 --json`', 'an entry with another `via` doesn\'t count', 'A replaced note keeps its relations']) expect(text, s).toContain(s);
  });

  it('ingest and contribute build on the newest note of a chain', async () => {
    for (const n of ['ingest', 'contribute']) {
      const text = await skill(n);
      for (const s of ['A hit with a non-empty `superseded_by` is history', '`{{cli}} related <note-path> --rel supersedes --depth 3 --json`']) expect(text, `${n}: ${s}`).toContain(s);
    }
  });

  it('contribute takes the core relations off a copy for a brain below schema 3', async () => {
    const text = await skill('contribute');
    expect(text).toContain('When the target brain is below schema 3, remove `supersedes`, `depends_on`, `applies_to` and `part_of` from the copy');
  });

  it('define-type offers the upgrade for a core relation too', async () => {
    const text = await skill('define-type');
    expect(text.match(/`links` field or a core relation/g)).toHaveLength(3);
  });

  it('skills name only real agents', async () => {
    const agents = (await readdir(packageCore().agentsDir)).map((f) => f.replace(/\.md$/, ''));
    for (const n of NAMES) {
      for (const [name] of (await skill(n)).matchAll(/[a-z-]+-reviewer/g)) expect(agents, `${n}: ${name}`).toContain(name);
    }
  });

  it('no skill pre-approves the shell', async () => {
    for (const n of NAMES) expect(Object.keys(await frontmatter(n)), n).not.toContain('allowed-tools');
  });
});
