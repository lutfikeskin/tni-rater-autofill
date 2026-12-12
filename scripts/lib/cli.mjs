// @ts-check
import { existsSync } from 'node:fs';

/** @param {string} message @returns {never} */
export function fail(message) {
  console.error(message);
  process.exit(1);
}

/**
 * Use the first occurrence. Check for a missing value only when the command
 * reads that option so earlier errors keep their precedence.
 * @param {string[]} args
 * @returns {(name: string) => string | null}
 */
export function optionReader(args) {
  return function option(name) {
    const index = args.indexOf(`--${name}`);
    if (index < 0) return null;
    const value = args[index + 1];
    if (value === undefined || value.startsWith('--')) {
      fail(`--${name} needs a value.`);
    }
    return value;
  };
}

/**
 * @param {string[]} args
 * @param {string[]} valueFlags
 * @param {string} [hint]
 */
export function usageInputs(
  args,
  valueFlags,
  hint = 'Run npm run pull first, or pass exported logs.',
) {
  const valued = new Set(valueFlags);
  const inputs = args.filter((arg, i) => !arg.startsWith('--') && !valued.has(args[i - 1]));
  if (!inputs.length) inputs.push('server-data');
  for (const input of inputs) {
    if (!existsSync(input)) {
      fail(`No usage data at ${input}. ${hint}`);
    }
  }
  return inputs;
}
