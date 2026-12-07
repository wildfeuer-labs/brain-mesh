import { dirname, isAbsolute, posix, relative, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs as nodeParseArgs } from 'node:util';

/** The brain-mesh checkout this runner lives in (`scenarios/lib/` is two levels down). */
export const CHECKOUT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export type Args =
  | { mode: 'run'; version: string; only: string[]; keep: boolean; base: string | null }
  | { mode: 'cleanup'; runDir: string };

/** Parses `<version> [--only a,b] [--keep] [--base <folder>]` or `--cleanup <run folder>`. */
export function parseArgs(argv: string[]): Args {
  let parsed;
  try {
    parsed = nodeParseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        only: { type: 'string' },
        keep: { type: 'boolean' },
        base: { type: 'string' },
        cleanup: { type: 'string' },
      },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const { values, positionals } = parsed;

  if (values.cleanup !== undefined) {
    if (values.cleanup === '') throw new UsageError('--cleanup needs a run folder');
    return { mode: 'cleanup', runDir: values.cleanup };
  }
  const [version, ...extra] = positionals;
  if (!version) throw new UsageError('A version is required, e.g. npm run scenarios -- 0.4.0-alpha.0');
  if (extra.length > 0) throw new UsageError(`Unexpected argument: ${extra[0]}`);
  const only = (values.only ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return { mode: 'run', version, only, keep: values.keep ?? false, base: values.base ?? null };
}

/** Prefix-matches selectors against ids; keeps the order of `ids`. */
export function resolveSelectors(selectors: string[], ids: string[]): string[] {
  for (const selector of selectors) {
    if (!ids.some((id) => id.startsWith(selector))) {
      throw new UsageError(`No scenario matches "${selector}"`);
    }
  }
  return ids.filter((id) => selectors.some((selector) => id.startsWith(selector)));
}

/** Where run folders go unless `--base` says otherwise. */
export function defaultBase(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string {
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || win32.join(home, 'AppData', 'Local');
    return win32.join(local, 'brain-mesh', 'scenario runs');
  }
  return posix.join(home, '.local', 'share', 'brain-mesh', 'scenario runs');
}

/** `path` is `dir` or lies under it (case-insensitive on Windows). */
function isInside(path: string, dir: string): boolean {
  const fold = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p));
  const rel = relative(fold(dir), fold(path));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Claude Code's own temp folder is wiped and sandboxed; runs there would lose their evidence. Inside the
 * brain-mesh checkout, `npx brain-mesh-ai-workspace@<v>` would resolve the local package, not the published one.
 */
export function assertBaseAllowed(path: string, checkout = CHECKOUT): void {
  if (isInside(path, checkout)) {
    throw new UsageError(
      `The run folder must not be inside the brain-mesh checkout (${checkout}): npx there runs the local package, not the published one. Pass --base <folder> elsewhere.`,
    );
  }
  if (/(^|[\\/])temp[\\/]claude([\\/]|$)/i.test(path)) {
    throw new UsageError(
      `The run folder must not be under Claude Code's temp folder (Temp/claude): ${path}. Pass --base <folder> elsewhere.`,
    );
  }
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** `20261207-1030` for repo names and `2026-12-07 1030` for the run folder. */
export function runStamp(d: Date): { stamp: string; folder: string } {
  const date = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}${pad(d.getMinutes())}`;
  return {
    stamp: `${date}-${time}`,
    folder: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`,
  };
}
