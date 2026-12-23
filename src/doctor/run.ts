import type { WorkspaceModel } from '../workspace/load.js';
import { conflictChecks } from './checks/conflicts.js';
import { frontmatterChecks } from './checks/frontmatter.js';
import { linkChecks } from './checks/links.js';
import { relationChecks } from './checks/relations.js';
import { safetyChecks } from './checks/safety.js';
import { structureChecks } from './checks/structure.js';
import { typeChecks } from './checks/types.js';
import { workspaceChecks } from './checks/workspace.js';
import { generatedChecks } from '../generate/plan.js';
import { sortFindings, type Finding } from './finding.js';

export type CheckFn = (ws: WorkspaceModel) => Finding[];

const CHECK_FNS: readonly CheckFn[] = [workspaceChecks, structureChecks, typeChecks, frontmatterChecks, linkChecks, relationChecks, safetyChecks, conflictChecks, generatedChecks];

/** Runs every check and sorts the findings; with `brain`, keeps that brain's findings and workspace-level ones. */
export function runChecks(ws: WorkspaceModel, brain?: string): Finding[] {
  const all = CHECK_FNS.flatMap((check) => check(ws));
  return sortFindings(brain === undefined ? all : all.filter((f) => f.brain === brain || f.brain === null));
}
