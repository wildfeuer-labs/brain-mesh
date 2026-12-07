import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertBaseAllowed,
  CHECKOUT,
  defaultBase,
  parseArgs,
  resolveSelectors,
  runStamp,
} from '../../../scenarios/lib/args.js';
import { allowedTools } from '../../../scenarios/lib/tools.js';

describe('scenario runner args', () => {
  it('parses version, only, keep, base', () => {
    expect(parseArgs(['0.4.0-alpha.0', '--only', 'P3,R', '--keep'])).toEqual({
      mode: 'run',
      version: '0.4.0-alpha.0',
      only: ['P3', 'R'],
      keep: true,
      base: null,
    });
  });

  it('requires a version', () => {
    expect(() => parseArgs([])).toThrow(/version/);
  });

  it('cleanup mode', () => {
    expect(parseArgs(['--cleanup', 'C:/x/run'])).toEqual({ mode: 'cleanup', runDir: 'C:/x/run' });
  });

  it('prefix selectors', () => {
    const ids = ['P1', 'P3', 'S2a', 'S2b'];
    expect(resolveSelectors(['S2', 'P3'], ids)).toEqual(['P3', 'S2a', 'S2b']);
    expect(() => resolveSelectors(['X9'], ids)).toThrow(/X9/);
  });

  it('default base on Windows', () => {
    expect(defaultBase({ LOCALAPPDATA: 'C:\\Users\\r\\AppData\\Local' }, 'win32', 'C:\\Users\\r')).toBe(
      'C:\\Users\\r\\AppData\\Local\\brain-mesh\\scenario runs',
    );
    expect(defaultBase({}, 'win32', 'C:\\Users\\r')).toBe(
      'C:\\Users\\r\\AppData\\Local\\brain-mesh\\scenario runs',
    );
  });

  it('default base on Linux', () => {
    expect(defaultBase({}, 'linux', '/home/r')).toBe('/home/r/.local/share/brain-mesh/scenario runs');
  });

  it("refuses a base under Claude Code's temp folder", () => {
    // an unrelated checkout: on Linux the Windows paths are relative and would resolve under the test's cwd (the checkout)
    expect(() => assertBaseAllowed('C:\\Users\\r\\AppData\\Local\\Temp\\claude\\s\\1\\x', '/no/checkout')).toThrow(/Claude Code/);
    expect(() => assertBaseAllowed('/tmp/x/Temp/claude/y', '/no/checkout')).toThrow(/Claude Code/);
    expect(() => assertBaseAllowed('c:\\Users\\r\\AppData\\Local\\temp\\CLAUDE\\s', '/no/checkout')).toThrow(/Claude Code/);
    expect(() => assertBaseAllowed('C:\\Users\\r\\AppData\\Local\\brain-mesh\\scenario runs', '/no/checkout')).not.toThrow();
  });

  it('refuses a base inside the brain-mesh checkout', () => {
    expect(() => assertBaseAllowed(join(CHECKOUT, 'runs'))).toThrow(/brain-mesh checkout/);
    expect(() => assertBaseAllowed(CHECKOUT)).toThrow(/brain-mesh checkout/);
    expect(() => assertBaseAllowed(join(CHECKOUT, '..', 'elsewhere'))).not.toThrow();
    expect(() => assertBaseAllowed(join(CHECKOUT, 'scenarios', 'x'), CHECKOUT)).toThrow(/brain-mesh checkout/);
    expect(() => assertBaseAllowed(`${CHECKOUT}-runs`)).not.toThrow();
    expect(existsSync(join(CHECKOUT, 'package.json'))).toBe(true);
  });

  it('stamp', () => {
    expect(runStamp(new Date(2026, 11, 7, 10, 30))).toEqual({
      stamp: '20261207-1030',
      folder: '2026-12-07 1030',
    });
  });

  it('allowed tools', () => {
    const withAgent = allowedTools('0.4.0', true);
    expect(withAgent).toContain('PowerShell(npx -y brain-mesh-ai-workspace@0.4.0:*)');
    expect(withAgent.endsWith(' Agent')).toBe(true);
    expect(allowedTools('0.4.0', false)).not.toContain('Agent');
  });
});
