import { parseArgs, UsageError } from './lib/args.js';

try {
  const args = parseArgs(process.argv.slice(2));
  console.log(JSON.stringify(args, null, 2));
} catch (error) {
  if (error instanceof UsageError) {
    console.error(error.message);
    process.exit(2);
  }
  throw error;
}
