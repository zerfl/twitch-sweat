import { readFileSync } from 'node:fs';

/** The release this code is, from package.json. Changed only by `pnpm release`. */
export const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
