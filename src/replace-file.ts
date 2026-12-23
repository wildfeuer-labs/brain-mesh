import { randomBytes } from 'node:crypto';
import { access, constants, lstat, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** Waits between attempts to rename over a file that another program holds open (Obsidian, antivirus on Windows). */
const RETRY_MS = [50, 100, 200, 400];

const isLocked = (err: unknown) => ['EPERM', 'EBUSY'].includes((err as NodeJS.ErrnoException).code ?? '');

/** The stats of the regular file `abs`; throws for a symbolic link, a folder or a missing file. */
async function statFile(abs: string) {
  const s = await lstat(abs);
  if (s.isSymbolicLink()) throw new Error('it is a symbolic link');
  if (!s.isFile()) throw new Error('it is not a file');
  return s;
}

/**
 * Replaces the text of the existing file `abs` as a whole: `next` goes to a temporary file in the same
 * folder, which is then renamed over `abs`, so a crash or a full disk never leaves `abs` cut short.
 * Keeps the file's mode. Throws, with `abs` untouched and the temporary file removed, when `abs` is a
 * symbolic link or read-only, when its text is not `expected` (default: the text at the start of the
 * call), or when it stays locked by another program.
 */
export async function replaceFile(abs: string, next: string, expected?: string): Promise<void> {
  const { mode } = await statFile(abs);
  // A rename only needs a writable folder, so it would replace a read-only file.
  await access(abs, constants.W_OK);
  const before = expected ?? (await readFile(abs, 'utf8'));
  const assertUnchanged = async () => {
    await statFile(abs);
    if ((await readFile(abs, 'utf8')) !== before) throw new Error('it changed since it was read');
  };
  await assertUnchanged();

  // A dot in front and no .md ending: never read as a note if a crash leaves it behind.
  const temp = join(dirname(abs), `.brain-mesh-${randomBytes(6).toString('hex')}.tmp`);
  try {
    const handle = await open(temp, 'wx', mode & 0o777);
    try {
      await handle.writeFile(next, 'utf8');
      await handle.chmod(mode & 0o777); // the umask may have taken bits away
      await handle.sync(); // on disk before the rename, or a power cut could leave an empty note
    } finally {
      await handle.close();
    }
    for (let attempt = 0; ; attempt++) {
      try {
        await assertUnchanged(); // right before each rename: the other program may have saved the file
        await rename(temp, abs);
        return;
      } catch (err) {
        const wait = RETRY_MS[attempt];
        if (wait === undefined || !isLocked(err)) throw err;
        await sleep(wait);
      }
    }
  } catch (err) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw err;
  }
}
