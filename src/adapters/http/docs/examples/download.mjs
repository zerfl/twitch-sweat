// Downloads every Sweatling image of one person into a folder.
//   node download.mjs <login> [folder]      (Node 22 or newer, with sweatling-client.js next to this file)
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createSweatlingClient } from './sweatling-client.js';

const [login, folder = './sweatlings'] = process.argv.slice(2);
if (!login) {
	console.error('Usage: node download.mjs <login> [folder]');
	process.exit(1);
}

const api = createSweatlingClient(process.env.SWEATLING_API);
await mkdir(folder, { recursive: true });

let count = 0;
// allForUser() walks every page for us, newest first.
for await (const sweatling of api.allForUser(login)) {
	const response = await fetch(sweatling.imageUrl).catch(() => null);
	if (!response?.ok) {
		console.error(`skipped ${sweatling.imageUrl}: ${response ? `HTTP ${response.status}` : 'unreachable'}`);
		continue;
	}
	const day = sweatling.completedAt.slice(0, 10);
	const file = join(folder, `${day}-${sweatling.id}.png`);
	await writeFile(file, Buffer.from(await response.arrayBuffer()));
	console.log(file);
	count++;
}
console.log(count === 0 ? `No Sweatlings found for ${login}.` : `Saved ${count} to ${folder}.`);
