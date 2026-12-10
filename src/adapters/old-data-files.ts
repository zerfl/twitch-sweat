import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { OldData } from '../core/import/import.ts';

const names = z.array(z.string());
const byName = <T>(value: z.ZodType<T>) => z.record(z.string(), value);

/**
 * Reads the old bot's JSON files from its data directory. A file that is not there counts as empty
 * and is named in `missing`; a file that is there but not in the old bot's shape is an error.
 */
export async function readOldData(dir: string): Promise<{ data: OldData; missing: string[] }> {
	if (!(await stat(dir).catch(() => null))?.isDirectory()) throw new Error(`${dir} is not a directory.`);

	const missing: string[] = [];
	const read = async <T>(name: string, schema: z.ZodType<T>, empty: T): Promise<T> => {
		let text: string;
		try {
			text = await readFile(join(dir, name), 'utf8');
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
			missing.push(name);
			return empty;
		}
		try {
			return schema.parse(JSON.parse(text));
		} catch (error) {
			throw new Error(
				`${join(dir, name)} is not in the old bot's format: ${error instanceof Error ? error.message : error}`,
			);
		}
	};

	const data: OldData = {
		optOuts: await read('ignore.json', names, []),
		meanings: await read('meanings.json', byName(z.string()), {}),
		bannedGifters: await read('bannedGifters.json', byName(names), {}),
		themes: await read('themes.json', byName(z.string()), {}),
	};
	return { data, missing };
}
