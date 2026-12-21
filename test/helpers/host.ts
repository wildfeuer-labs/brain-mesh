import { githubRepoOf } from '../../src/host/github.js';
import type { Host, OwnerStatus, Permission, PullRequestInput, SettingOutcome } from '../../src/host/host.js';
import type { CliError } from '../../src/output.js';

export interface FakeHostOptions {
  login?: string;
  repoUrl?: string;
  loginError?: CliError;
  createError?: CliError;
  /** Keyed `owner/name`; default 'write'. */
  permissions?: Record<string, Permission>;
  /** Keyed `@owner|owner/name`; default 'ok'. */
  owners?: Record<string, OwnerStatus>;
  /** Thrown from every network method once `failAfter` calls have succeeded. */
  failWith?: CliError;
  failAfter?: number;
  /** Thrown by `createPullRequest` after it records the call. */
  prError?: CliError;
  /** 'forbidden' refuses every setting with reason 'HTTP 403'; default: all applied. */
  settingsResult?: 'applied' | 'forbidden';
  /** One setting's answer, over `settingsResult`. */
  settings?: { autoMerge?: SettingOutcome; deleteBranchOnMerge?: SettingOutcome; ruleset?: SettingOutcome };
  /** Open pull requests, keyed `owner/name head`, as URLs. */
  openPrs?: Record<string, string>;
  /** The core version npm's `latest` tag names; default null (unknown, as when offline). */
  latestCore?: string | null;
}

/**
 * A host that answers from memory. `created` lists the repo names it was asked to create;
 * `calls` records `permission o/r`, `ownerStatus @x o/r`, `pr o/r head`, `settings o/r`, `ruleset o/r check` and `findPr o/r head`.
 */
export function fakeHost(o: FakeHostOptions = {}): Host & { created: string[]; calls: string[]; prs: PullRequestInput[] } {
  const created: string[] = [];
  const prs: PullRequestInput[] = [];
  const calls: string[] = [];
  let ok = 0;
  const base: SettingOutcome = o.settingsResult === 'forbidden' ? { applied: false, reason: 'HTTP 403' } : { applied: true };
  const step = (call: string) => {
    calls.push(call);
    if (o.failWith !== undefined && ok >= (o.failAfter ?? 0)) throw o.failWith;
    ok++;
  };
  return {
    created,
    calls,
    prs,
    async login() {
      if (o.loginError) throw o.loginError;
      return o.login ?? 'octo-user';
    },
    async createPrivateRepo(name) {
      if (o.createError) throw o.createError;
      created.push(name);
      return o.repoUrl ?? `https://github.com/${o.login ?? 'octo-user'}/${name}.git`;
    },
    repoOf: githubRepoOf,
    cloneUrl: (repo) => `https://github.com/${repo.owner}/${repo.name}.git`,
    async permission(repo) {
      const key = `${repo.owner}/${repo.name}`;
      step(`permission ${key}`);
      return o.permissions?.[key] ?? 'write';
    },
    async ownerStatus(owner, repo) {
      const key = `${repo.owner}/${repo.name}`;
      step(`ownerStatus ${owner} ${key}`);
      return o.owners?.[`${owner}|${key}`] ?? 'ok';
    },
    async createPullRequest(pr) {
      const key = `${pr.repo.owner}/${pr.repo.name}`;
      step(`pr ${key} ${pr.head}`);
      prs.push(pr);
      if (o.prError !== undefined) throw o.prError;
      return { number: prs.length, url: `https://github.com/${key}/pull/${prs.length}` };
    },
    async setRepoSettings(repo) {
      step(`settings ${repo.owner}/${repo.name}`);
      return { autoMerge: o.settings?.autoMerge ?? base, deleteBranchOnMerge: o.settings?.deleteBranchOnMerge ?? base };
    },
    async protectDefaultBranch(repo, check) {
      step(`ruleset ${repo.owner}/${repo.name} ${check}`);
      return o.settings?.ruleset ?? base;
    },
    async findPullRequest(repo, head) {
      const key = `${repo.owner}/${repo.name}`;
      step(`findPr ${key} ${head}`);
      return o.openPrs?.[`${key} ${head}`] ?? null;
    },
    async latestCoreVersion() {
      return o.latestCore ?? null;
    },
  };
}
