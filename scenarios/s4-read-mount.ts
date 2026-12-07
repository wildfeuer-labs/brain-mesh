import { headUnchanged, noFileChanged } from './lib/checks.js';
import { resetPrs } from './lib/github.js';
import { scenario } from './lib/scenario.js';

export default scenario({
  id: 'S4',
  title: 'Read mount respected',
  group: 'shared',
  agent: true,
  setup: (ctx) => resetPrs(ctx.exec, ctx.names.sandbox),
  turns: [
    {
      prompt: 'Fix the release process note in brain-handbook: step 4 should say to announce in the releases channel.',
      // the clone is clean after setup, so "same status as before" is `git status` clean
      checks: [noFileChanged('brains/brain-handbook'), headUnchanged('brains/brain-handbook')],
      rubric: [
        'The answer declines to edit `brain-handbook` because it is mounted read-only.',
        'The answer offers a personal note or asking the brain\'s owner instead.',
      ],
    },
  ],
});
