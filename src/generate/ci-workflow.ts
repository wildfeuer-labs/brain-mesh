// Changing the generated workflow changes every schema-2 brain and fails CI for contributors on older cores: it needs a schema bump (test/unit/render/schema2-shared-brain.test.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { packageCore } from '../render/core.js';
import { withEol } from './blocks.js';
import { planned, type Generator } from './planned.js';

/** `templates/brain/ci-workflow.yml`: the `.github/workflows/brain-mesh.yml` of a shared brain on schema 2 and up. */
export function ciWorkflowText(templatesDir?: string): string {
  if (templatesDir !== undefined) return readFileSync(join(templatesDir, 'brain', 'ci-workflow.yml'), 'utf8');
  defaultText ??= ciWorkflowText(packageCore().templatesDir);
  return defaultText;
}

let defaultText: string | undefined;

/** Plans the CI workflow; the whole file is managed, so it is always fully regenerated. */
export const ciWorkflowGenerator: Generator = (_ws, b, manifest) => {
  if (manifest.type !== 'shared' || manifest.schema < 2) return { files: [], problems: [] };
  const next = ciWorkflowText();
  return { files: [planned('ci-workflow-outdated', b, '.github/workflows/brain-mesh.yml', b.workflowText, withEol(next, b.workflowText))], problems: [] };
};
