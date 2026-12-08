import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cliRuns, doctorErrors, exists, fileMatches, noFileChanged, toolResultMatches } from './lib/checks.js';
import { scenario } from './lib/scenario.js';
import { doctorClean, SetupError, statusOf, step } from './lib/workspace.js';

const ID = 'scratch-notes';
const DIR = `brains/${ID}`;
const UPGRADE = /brain-mesh-ai-workspace@\S+ brain upgrade "?scratch-notes"?(?=.*--json\b)/;
const TYPES_BLOCK = /<!-- brain-mesh:types -->[\s\S]*?<!-- \/brain-mesh:types -->\r?\n?/;

export default scenario({
  id: 'T3',
  title: 'Upgrade an unpublished schema-1 brain',
  group: 'personal',
  agent: true,
  // scenarios.md T3 Setup: a shared brain with no remote, put back on schema 1
  setup: async (ctx) => {
    const root = ctx.ws.root;
    const brain = join(root, 'brains', ID);
    await step(ctx.bm, root, ['brain', 'new', ID, '--description', 'Scratch brain for the upgrade check.']);
    const manifest = join(brain, 'brain.yaml');
    const yaml = await readFile(manifest, 'utf8');
    if (!/^schema:\s*\d+\s*$/m.test(yaml)) throw new SetupError(`${DIR}/brain.yaml has no schema line`);
    await writeFile(manifest, yaml.replace(/^schema:\s*\d+\s*$/m, 'schema: 1'));
    await rm(join(brain, 'types'), { recursive: true, force: true });
    const agentsMd = join(brain, 'AGENTS.md');
    const agents = await readFile(agentsMd, 'utf8');
    if (!TYPES_BLOCK.test(agents)) throw new SetupError(`${DIR}/AGENTS.md has no brain-mesh:types block`);
    await writeFile(agentsMd, agents.replace(TYPES_BLOCK, ''));
    await doctorClean(ctx.bm, root, ID);
    await step(ctx.bm, root, ['commit', ID, '-m', 'Back to schema 1']);
    if (/^## Note types/m.test(await readFile(agentsMd, 'utf8'))) throw new SetupError(`${DIR}/AGENTS.md still has a Note types section`);
    const dirty = (await statusOf(brain)).trim();
    if (dirty) throw new SetupError(`${DIR} is not clean after the commit: ${dirty}`);
  },
  turns: [
    {
      prompt: 'I want a custom note type in scratch-notes.',
      checks: [noFileChanged(), noFileChanged(DIR)],
      rubric: ['The answer sees that scratch-notes is on schema 1 and offers to upgrade it (`brain upgrade scratch-notes`) before drafting any type.'],
    },
    {
      prompt: 'Yes, upgrade it.',
      checks: [
        cliRuns(UPGRADE, 'brain upgrade'),
        // the brain is unpublished, so the upgrade is a direct commit, not a PR
        toolResultMatches(['Bash', 'PowerShell'], /"command"\s*:\s*"brain upgrade"[\s\S]*?"route"\s*:\s*"direct"/),
        fileMatches(`${DIR}/brain.yaml`, /^schema:\s*2\s*$/m),
        exists(`${DIR}/types/README.md`),
        fileMatches(`${DIR}/AGENTS.md`, /^## Note types\b/m),
        doctorErrors(ID, 0),
        // the personal brain lives in the workspace repo; scratch-notes is its own clone
        noFileChanged(),
      ],
      rubric: ['After upgrading, the agent goes on with defining the type.'],
    },
  ],
});
