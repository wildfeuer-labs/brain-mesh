/** Model that grades rubric lines; one constant so grading does not drift between runs. */
export const GRADER_MODEL = 'claude-sonnet-5-5';
export const MAX_ATTEMPTS = 3;
export const TURN_TIMEOUT_MS = 600_000;

/** The `--allowedTools` list from scenarios.md Setup, pinned to the tested version. */
export function allowedTools(version: string, withAgent: boolean): string {
  const bm = `npx -y brain-mesh-ai-workspace@${version}:*`;
  const tools = [
    'Read',
    'Write',
    'Edit',
    'Glob',
    'Grep',
    `Bash(${bm})`,
    `PowerShell(${bm})`,
    'Bash(rm:*)',
    'Bash(mv:*)',
    'Bash(mkdir:*)',
    'Bash(ls:*)',
    'PowerShell(Remove-Item:*)',
    'PowerShell(Move-Item:*)',
  ];
  if (withAgent) tools.push('Agent');
  return tools.join(' ');
}

/** Scenarios the runner never runs; the report lists them so a run is never silently incomplete. */
export const BY_HAND: { id: string; what: string }[] = [
  { id: 'C1', what: 'VS Code Copilot smoke test: skills and agents load (scenarios.md, Copilot smoke test)' },
  { id: 'C2', what: 'VS Code Copilot smoke test: capture through the CLI (scenarios.md, Copilot smoke test)' },
  { id: 'C3', what: 'VS Code Copilot smoke test: ask a question (scenarios.md, Copilot smoke test)' },
  { id: 'M3', what: 'Obsidian open while mounting and unmounting' },
  { id: 'Auto-approve', what: 'folder trust and the permissions.allow rules (getting-started.md)' },
];
