import { Command } from 'commander';
import { defaultCommands } from '../../src/commands/index.js';

/** Parses a skill's or agent's `{{cli}} …` call with the real command definition; returns commander's error, or null. */
export function cliCallError(call: string): string | null {
  const tokens = [...call.matchAll(/"[^"]*"|\S+/g)].map((m) => (m[0].startsWith('"') ? 'x' : m[0].replace(/<[^>]*>/g, 'x')));
  // A command name may have two words (`brain upgrade`): take the longest name the call starts with.
  const def = [...defaultCommands]
    .sort((a, b) => b.name.length - a.name.length)
    .find((c) => c.name.split(' ').every((w, i) => tokens[i] === w));
  if (def === undefined) return `unknown command ${tokens[0]}`;
  tokens.splice(0, def.name.split(' ').length - 1);
  const cmd = new Command(def.name)
    .option('--json')
    .exitOverride()
    .configureOutput({ writeOut: () => {}, writeErr: () => {} });
  def.configure?.(cmd);
  cmd.action(() => {});
  try {
    cmd.parse(tokens.slice(1), { from: 'user' });
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}
