/** A repository on the host. */
export interface RepoRef {
  owner: string;
  name: string;
}

/** The authenticated user's access to a repo, highest role first. */
export type Permission = 'admin' | 'maintain' | 'write' | 'triage' | 'read' | 'none';

/** Whether an owner exists and has write access; 'unknown' when the host would not say (e.g. 403). */
export type OwnerStatus = 'ok' | 'not-found' | 'no-write' | 'unknown';

/** One repo setting: applied, or not with the host's reason (e.g. no admin rights, or the plan lacks it). */
export type SettingOutcome = { applied: true } | { applied: false; reason: string };

export interface PullRequestInput {
  repo: RepoRef;
  head: string;
  base: string;
  title: string;
  body: string;
}

/**
 * The git host, seen from brain-mesh (spec 9.4). Network methods throw CliError `E_OFFLINE`,
 * `E_GH_MISSING`, `E_GH_AUTH` or `E_HOST` when the host cannot be asked.
 */
export interface Host {
  /** Login of the authenticated user. */
  login(): Promise<string>;
  /** Creates an empty private repo in the user's own namespace and returns its clone URL. Throws `E_REPO_CREATE`. */
  createPrivateRepo(name: string): Promise<string>;
  /** The repo a clone URL names on this host; null when the URL is not on this host. */
  repoOf(url: string): RepoRef | null;
  /** The canonical clone URL of `repo` on this host (https, so it works without an SSH key). */
  cloneUrl(repo: RepoRef): string;
  /** The authenticated user's access to `repo`; 'none' when the host answers 404. */
  permission(repo: RepoRef): Promise<Permission>;
  /** Whether `owner` ("@login" or "@org/team") exists and has write access to `repo`. */
  ownerStatus(owner: string, repo: RepoRef): Promise<OwnerStatus>;
  /** Opens a pull request. Throws `E_PR_CREATE` with the host's reason (e.g. one already exists for `head`). */
  createPullRequest(pr: PullRequestInput): Promise<{ number: number; url: string }>;
  /**
   * Turns on auto-merge and delete-branch-on-merge for `repo`, each with its outcome. A 403 or 404 refuses
   * both with the host's message; a setting the host accepted but left unchanged is not applied.
   */
  setRepoSettings(
    repo: RepoRef,
    s: { allowAutoMerge: boolean; deleteBranchOnMerge: boolean },
  ): Promise<{ autoMerge: SettingOutcome; deleteBranchOnMerge: SettingOutcome }>;
  /**
   * Adds a ruleset on the default branch: a pull request is required (no approvals), the status check
   * `requiredCheck` must pass, and force pushes and deletion are blocked. A 403 or 404 is not applied, with the host's message.
   */
  protectDefaultBranch(repo: RepoRef, requiredCheck: string): Promise<SettingOutcome>;
  /** The URL of the open pull request from branch `head` of `repo` itself; null when there is none. */
  findPullRequest(repo: RepoRef, head: string): Promise<string | null>;
  /**
   * The core version npm's `latest` tag names, which a shared brain's CI installs; null when npm
   * cannot be asked. Never throws: callers only use it for a warning.
   */
  latestCoreVersion(): Promise<string | null>;
}
