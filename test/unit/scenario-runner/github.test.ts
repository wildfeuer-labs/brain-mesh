import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Exec } from '../../../scenarios/lib/claude.js';
import {
  Ledger,
  cleanup,
  createScratchRepo,
  finishRepos,
  grantTeam,
  leftovers,
  onInterrupt,
  resetPrs,
  scratchNames,
} from '../../../scenarios/lib/github.js';

const ok = (stdout = '') => ({ code: 0, stdout, stderr: '', timedOut: false });
const fail = (stderr: string) => ({ code: 1, stdout: '', stderr, timedOut: false });
const newLedger = () => new Ledger(join(mkdtempSync(join(tmpdir(), 'ledger ')), 'github-ledger.json'));
const recorder = (reply: (args: string[]) => ReturnType<typeof ok> = () => ok()) => {
  const calls: string[][] = [];
  const exec: Exec = async (_cmd, args) => {
    calls.push(args);
    return reply(args);
  };
  return { calls, exec };
};

describe('github scratch repos', () => {
  it('names repos from the stamp and login', () => {
    const n = scratchNames('20261207-1030', 'ramon');
    expect(n.sandbox).toBe('wildfeuer-labs/brain-sandbox-20261207-1030');
    expect(n.registryPrivate).toBe('wildfeuer-labs/brain-registry-private-20261207-1030');
    expect(n.linked).toBe('wildfeuer-labs/brain-linked-20261207-1030');
    expect(n.mounts).toBe('ramon/ai-workspace-mounts-20261207-1030');
  });

  it('ledger before create', async () => {
    const ledger = newLedger();
    const exec: Exec = async () => {
      throw new Error('boom');
    };
    await expect(createScratchRepo(exec, ledger, 'wildfeuer-labs/x-1', 'private')).rejects.toThrow('boom');
    expect(await ledger.list()).toEqual(['wildfeuer-labs/x-1']);
  });

  it('ledger file is JSON with a trailing newline and ignores duplicates', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ledger '));
    const file = join(dir, 'github-ledger.json');
    const ledger = new Ledger(file);
    await ledger.add('a/b');
    await ledger.add('a/b');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ repos: ['a/b'] });
    expect(readFileSync(file, 'utf8').endsWith('\n')).toBe(true);
  });

  it('cleanup deletes every ledger repo and survives a failure', async () => {
    const ledger = newLedger();
    for (const r of ['o/a', 'o/b', 'o/c']) await ledger.add(r);
    const { calls, exec } = recorder((args) => (args[2] === 'o/b' ? fail('HTTP 500') : ok()));
    const res = await cleanup(exec, ledger);
    expect(calls.filter((c) => c[1] === 'delete')).toHaveLength(3);
    expect(res.deleted).toEqual(['o/a', 'o/c']);
    expect(res.failed).toEqual([{ repo: 'o/b', error: 'HTTP 500' }]);
  });

  it('cleanup treats 404 as deleted', async () => {
    const ledger = newLedger();
    await ledger.add('o/a');
    const { exec } = recorder(() => fail('GraphQL: Could not resolve to a Repository (HTTP 404)'));
    expect((await cleanup(exec, ledger)).deleted).toEqual(['o/a']);
  });

  it('cleanup on SIGINT deletes every ledger repo', async () => {
    const ledger = newLedger();
    await ledger.add('o/a');
    await ledger.add('o/b');
    const { calls, exec } = recorder();
    const handlers: Record<string, () => void> = {};
    const order: string[] = [];
    const proc = {
      once: (ev: string, fn: () => void) => {
        handlers[ev] = fn;
        return proc;
      },
      exit: (code?: number) => {
        order.push(`exit ${code}`);
      },
    } as unknown as Pick<NodeJS.Process, 'once' | 'exit'>;
    onInterrupt(async () => {
      order.push('cleanup');
      await cleanup(exec, ledger);
    }, proc);
    handlers.SIGINT!();
    await new Promise((r) => setTimeout(r, 20));
    expect(order).toEqual(['cleanup', 'exit 130']);
    expect(calls.filter((c) => c[1] === 'delete')).toHaveLength(2);
  });

  it('finishRepos with keep deletes nothing and prints the delete commands', async () => {
    const ledger = newLedger();
    await ledger.add('wildfeuer-labs/brain-sandbox-20261207-1030');
    await ledger.add('me/ai-workspace-mounts-20261207-1030');
    const { calls, exec } = recorder();
    const lines: string[] = [];
    const r = await finishRepos(exec, ledger, true, (l) => lines.push(l))();
    expect(calls).toEqual([]);
    expect(lines).toEqual([
      '--keep: delete the scratch repos yourself:',
      '  gh repo delete wildfeuer-labs/brain-sandbox-20261207-1030 --yes',
      '  gh repo delete me/ai-workspace-mounts-20261207-1030 --yes',
    ]);
    expect(r).toEqual({ deleted: [], kept: ['wildfeuer-labs/brain-sandbox-20261207-1030', 'me/ai-workspace-mounts-20261207-1030'] });
  });

  it('finishRepos without keep deletes every ledger repo and reports failed deletes as kept', async () => {
    const ledger = newLedger();
    await ledger.add('o/a-1');
    await ledger.add('o/b-1');
    const { calls, exec } = recorder((args) => (args[2] === 'o/b-1' ? fail('HTTP 403 forbidden') : ok()));
    const lines: string[] = [];
    const r = await finishRepos(exec, ledger, false, (l) => lines.push(l))();
    expect(calls).toEqual([
      ['repo', 'delete', 'o/a-1', '--yes'],
      ['repo', 'delete', 'o/b-1', '--yes'],
    ]);
    expect(r).toEqual({ deleted: ['o/a-1'], kept: ['o/b-1 (delete failed: HTTP 403 forbidden)'] });
    expect(lines).toEqual(['could not delete o/b-1: HTTP 403 forbidden']);
  });

  it('a closed ledger refuses new repos, so nothing is created after cleanup read it', async () => {
    const ledger = newLedger();
    await ledger.add('o/a-1');
    ledger.close();
    await expect(ledger.add('o/b-1')).rejects.toThrow('run is stopping');
    expect(await ledger.list()).toEqual(['o/a-1']);
    const { calls, exec } = recorder();
    await expect(createScratchRepo(exec, ledger, 'o/b-1', 'private')).rejects.toThrow('run is stopping');
    expect(calls).toEqual([]);
  });

  it('a ledger closed while add() is writing refuses the create, but keeps the entry for --cleanup', async () => {
    const ledger = newLedger();
    const { calls, exec } = recorder();
    const creating = createScratchRepo(exec, ledger, 'o/racing-1', 'private');
    ledger.close();
    await expect(creating).rejects.toThrow('run is stopping');
    expect(calls).toEqual([]);
    expect(await ledger.list()).toEqual(['o/racing-1']);
  });

  it('finishRepos closes the ledger before it reads it', async () => {
    const ledger = newLedger();
    await ledger.add('o/a-1');
    const { exec } = recorder();
    await finishRepos(exec, ledger, false, () => {})();
    await expect(ledger.add('o/late-1')).rejects.toThrow('run is stopping');
    const kept = newLedger();
    await finishRepos(exec, kept, true, () => {})();
    await expect(kept.add('o/late-2')).rejects.toThrow('run is stopping');
  });

  it('finishRepos runs once: SIGINT during the final cleanup waits for it instead of deleting again', async () => {
    const ledger = newLedger();
    await ledger.add('o/a-1');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const calls: string[][] = [];
    const exec: Exec = async (_cmd, args) => {
      calls.push(args);
      await gate;
      return ok();
    };
    const finish = finishRepos(exec, ledger, false, () => {});
    const first = finish();
    const second = finish();
    release();
    expect(await second).toEqual(await first);
    expect(await finish()).toEqual({ deleted: ['o/a-1'], kept: [] });
    expect(calls).toHaveLength(1);
  });

  it('leftovers lists old scratch repos only, as full names', async () => {
    const { exec } = recorder((args) =>
      args[2] === 'wildfeuer-labs'
        ? ok(JSON.stringify([
            { name: 'brain-sandbox-20261201-0900' },
            { name: 'brain-sandbox-20261207-1030' },
            { name: 'brain-linked-20261201-0900' },
            { name: 'brain-sandbox' },
          ]))
        : ok('[]'),
    );
    expect(await leftovers(exec, 'ramon', '20261207-1030')).toEqual(['wildfeuer-labs/brain-sandbox-20261201-0900', 'wildfeuer-labs/brain-linked-20261201-0900']);
  });

  it('grant team', async () => {
    const { calls, exec } = recorder();
    await grantTeam(exec, 'wildfeuer-labs/brain-sandbox-1');
    expect(calls[0]).toEqual([
      'api', '-X', 'PUT',
      'orgs/wildfeuer-labs/teams/brain-sandbox-writers/repos/wildfeuer-labs/brain-sandbox-1',
      '-f', 'permission=push',
    ]);
  });

  it('resetPrs closes open PRs and deletes mesh branches', async () => {
    const { calls, exec } = recorder((args) => {
      if (args[0] === 'pr' && args[1] === 'list') return ok('[{"number":4}]');
      if (args[0] === 'api' && args[1]?.includes('matching-refs')) return ok('[{"ref":"refs/heads/mesh/x"}]');
      return ok();
    });
    await resetPrs(exec, 'o/r');
    expect(calls).toContainEqual(['pr', 'close', '4', '--repo', 'o/r', '--delete-branch']);
    expect(calls).toContainEqual(['api', '-X', 'DELETE', 'repos/o/r/git/refs/heads/mesh/x']);
  });

  it('creates repos empty: no --add-readme', async () => {
    const { calls, exec } = recorder();
    await createScratchRepo(exec, newLedger(), 'o/r', 'public');
    expect(calls[0]).toEqual(['repo', 'create', 'o/r', '--public']);
  });

  it('resetPrs treats an empty repo (no refs) as nothing to delete', async () => {
    const { exec } = recorder((args) =>
      args[0] === 'pr' ? ok('[]') : fail('gh: Git Repository is empty. (HTTP 409)'),
    );
    await expect(resetPrs(exec, 'o/r')).resolves.toBeUndefined();
  });

  it('resetPrs tries everything then throws one error naming each failure', async () => {
    const { calls, exec } = recorder((args) => {
      if (args[0] === 'pr' && args[1] === 'list') return ok('[{"number":1},{"number":2}]');
      if (args[0] === 'pr' && args[2] === '1') return fail('cannot close');
      if (args[1]?.includes('matching-refs')) return ok('[{"ref":"refs/heads/mesh/a"},{"ref":"refs/heads/mesh/b"}]');
      if (args[0] === 'api' && args[3]?.endsWith('mesh/a')) return fail('locked');
      return ok();
    });
    const err = await resetPrs(exec, 'o/r').catch((e: Error) => e);
    expect((err as Error).message).toContain('close #1: cannot close');
    expect((err as Error).message).toContain('delete refs/heads/mesh/a: locked');
    expect(calls).toContainEqual(['pr', 'close', '2', '--repo', 'o/r', '--delete-branch']);
    expect(calls).toContainEqual(['api', '-X', 'DELETE', 'repos/o/r/git/refs/heads/mesh/b']);
  });
});
