import { fileURLToPath } from 'node:url';

/** Absolute path of `test/fixtures`. Kept free of vitest so the scenario runner can import it. */
export const FIXTURES_DIR = fileURLToPath(new URL('../fixtures', import.meta.url));
