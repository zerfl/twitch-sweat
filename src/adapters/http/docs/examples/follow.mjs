// Prints every new Sweatling as it is made. Stop it and start it again: it carries on where it left off.
//   node follow.mjs            (Node 22 or newer, with sweatling-client.js next to this file)
import { readFile, writeFile } from 'node:fs/promises';
import { createSweatlingClient } from './sweatling-client.js';

const api = createSweatlingClient(process.env.SWEATLING_API);
const cursorFile = process.env.CURSOR_FILE ?? './sweatling-cursor.txt';

// The last deliverySeq we handled, saved between runs. Without one we start from now.
const saved = await readFile(cursorFile, 'utf8').catch(() => null);
const after = saved === null ? null : Number(saved);
console.log(after === null ? 'Following from now.' : `Resuming after ${after}.`);

api.follow({
	after,
	onStatus: (status) => console.log(`[${status}]`),
	onSweatling: async (sweatling) => {
		console.log(`#${sweatling.deliverySeq} ${sweatling.subjectName} (${sweatling.triggerKind}) ${sweatling.imageUrl}`);
		await writeFile(cursorFile, String(sweatling.deliverySeq));
	},
});
