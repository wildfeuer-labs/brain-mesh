import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { packageCore } from '../render/core.js';

/** The files of a new registry, keyed by repo-relative path; `{{pin}}` is the only placeholder. */
export async function registryFiles(pin: string): Promise<Record<string, string>> {
  const dir = join(packageCore().templatesDir, 'registry');
  const read = async (name: string) => (await readFile(join(dir, name), 'utf8')).replaceAll('{{pin}}', pin);
  return {
    'registry.yaml': await read('registry.yaml'),
    'README.md': await read('README.md'),
    '.github/workflows/registry.yml': await read('workflow.yml'),
  };
}
