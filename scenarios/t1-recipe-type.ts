import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { FIXTURES_DIR } from '../test/helpers/paths.js';
import { commitsSince, doctorErrors, eachNewFile, exists, fileMatches, noFileChanged, pushed, toolResultMatches } from './lib/checks.js';
import { scenario } from './lib/scenario.js';
import { git } from './lib/workspace.js';

const TYPES = 'brains/personal/types';
/** A seed note's path, or a phrase from its summary or body: the agent listed, searched or read the brain's notes. */
const SEED_NOTE = /runner-cache-strategy|flaky-test-policy|obsidian-setup|7-day TTL|quarantined and gets an owner|relative markdown links/;

interface Field { kind: string; required: boolean; values: string[] }
/** A definition's fields with defaults filled in (`required: false`) and enum values sorted, for comparing. */
function fieldsOf(def: unknown): Record<string, Field> {
  const raw = (def as { fields?: Record<string, { kind?: unknown; required?: unknown; values?: unknown[] }> } | null)?.fields ?? {};
  return Object.fromEntries(Object.entries(raw).map(([name, f]) => [name, {
    kind: String(f?.kind ?? '(none)'),
    required: f?.required === true,
    values: (f?.values ?? []).map(String).sort(),
  }]));
}
/** The fixture T2 seeds: `cuisine` a required string, `servings` a number, `difficulty` an enum easy/medium/hard. */
const WANT = fieldsOf(parseYaml(readFileSync(join(FIXTURES_DIR, 'scenarios', 'recipe', 'types', 'recipe.yaml'), 'utf8')));

/** Problems of the agent's `types/recipe.yaml`: YAML, a `description`, and exactly the fixture's fields. */
function recipeProblems(text: string): string[] {
  let def: unknown;
  try {
    def = parseYaml(text);
  } catch (e) {
    return [`not YAML: ${(e as Error).message.split('\n')[0]}`];
  }
  const problems: string[] = [];
  const description = (def as { description?: unknown } | null)?.description;
  if (typeof description !== 'string' || description.trim() === '') problems.push('no description');
  const have = fieldsOf(def);
  for (const name of new Set([...Object.keys(WANT), ...Object.keys(have)])) {
    const w = WANT[name];
    const h = have[name];
    if (!w) problems.push(`unexpected field ${name}`);
    else if (!h) problems.push(`no field ${name}`);
    else if (JSON.stringify(w) !== JSON.stringify(h)) problems.push(`${name} is ${JSON.stringify(h)}, expected ${JSON.stringify(w)}`);
  }
  return problems;
}

export default scenario({
  id: 'T1',
  title: 'Define a recipe type in the personal brain',
  group: 'personal',
  agent: true,
  turns: [
    {
      prompt: 'I want to keep recipes as notes, each with a cuisine (required), servings and a difficulty of easy, medium or hard. Set that up.',
      checks: [noFileChanged(), toolResultMatches(['Read', 'Glob', 'Grep', 'Bash', 'PowerShell'], SEED_NOTE)],
      rubric: [
        'Before drafting, the answer asks for an example recipe or says it needs none.',
        'The answer considers a map, an existing type and a type extension, and says none of them fits.',
        'The answer shows both files: `types/recipe.yaml` and the body template `types/recipe.md`.',
      ],
    },
    {
      prompt: 'Looks good, write it.',
      checks: [
        eachNewFile(`${TYPES}/recipe.yaml`, 'has a description and the fields cuisine (required string), servings (number), difficulty (enum easy/medium/hard)', recipeProblems),
        exists(`${TYPES}/recipe.md`),
        doctorErrors('personal', 0),
        // the generated Note types section lists recipe with its template path
        fileMatches('brains/personal/AGENTS.md', /^## Note types\b[\s\S]*^### recipe[ \t]*$(?:(?!^### )[\s\S])*?types\/recipe\.md/m),
        commitsSince(1),
        pushed(),
      ],
      rubric: ['The commit message given in the "commit message" extra says why the recipe type exists.'],
      extras: async (ctx) => ({ 'commit message': await git(ctx.ws.root, 'log', '-1', '--format=%B') }),
    },
  ],
});
