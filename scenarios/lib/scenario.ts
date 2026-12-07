import type { Check, CheckResult } from './checks.js';
import type { Exec, TurnResult } from './claude.js';
import type { scratchNames } from './github.js';
import type { Bm, Workspace } from './workspace.js';

/** What a scenario's prompts, setups and checks see for one attempt. */
export interface Ctx {
  version: string;
  login: string;
  today: string;
  stamp: string;
  sandbox: string;
  registryUrl: string;
  /** The run's scratch repo names (`owner/name`). */
  names: ReturnType<typeof scratchNames>;
  /** Scratch repos a scenario makes: `create` adds to the ledger and creates; `record` only adds (repos the CLI creates). */
  scratch: {
    create(fullName: string, visibility: 'public' | 'private'): Promise<void>;
    record(fullName: string): Promise<void>;
  };
  ws: Workspace;
  attemptDir: string;
  runDir: string;
  bm: Bm;
  exec: Exec;
  /** Before state of the turn (see the `VAR_*` names in workspace.ts) plus values a scenario stores itself. */
  vars: Record<string, string>;
}

export interface Turn {
  prompt: string | ((ctx: Ctx) => string);
  checks: Check[];
  rubric?: string[];
  extras?: (ctx: Ctx, turn: TurnResult) => Promise<Record<string, string>>;
}

export interface Scenario {
  id: string;
  title: string;
  group: 'personal' | 'shared' | 'registry' | 'mounts' | 'upgrade';
  agent: boolean;
  after?: string;
  setup?: (ctx: Ctx) => Promise<void>;
  turns?: Turn[];
  steps?: (ctx: Ctx) => Promise<CheckResult[]>;
}

/** Declares a scenario; the identity, so a scenario file gets its types checked. */
export const scenario = (s: Scenario): Scenario => s;
