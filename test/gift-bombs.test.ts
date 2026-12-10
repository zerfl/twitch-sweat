import { expect, test } from 'vitest';
import { bootApp } from './harness/boot.ts';

test('ten 100-sub gift bombs arriving at once all become Sweatlings, one per Gifter and one per recipient', async () => {
	const app = await bootApp({ imagesPerMinute: 100_000 });
	const notices: Promise<void>[] = [];
	for (let bomb = 0; bomb < 10; bomb++) {
		const gifter = { id: `9${bomb}`, login: `gifter_${bomb}`, displayName: `Gifter_${bomb}` };
		const communityGiftId = `bomb-${bomb}`;
		notices.push(
			app.twitch.notice({ type: 'community_sub_gift', chatter: gifter, tier: '1000', communityGiftId, total: 100 }),
		);
		for (let i = 0; i < 100; i++) {
			const recipient = { id: `7${bomb}${i}`, login: `viewer_${bomb}_${i}`, displayName: `Viewer_${bomb}_${i}` };
			notices.push(app.twitch.notice({ type: 'sub_gift', chatter: gifter, tier: '1000', recipient, communityGiftId }));
		}
	}
	await Promise.all(notices);
	await app.idle();

	const byOutcome = await app.db
		.selectFrom('generations')
		.select((eb) => ['trigger_kind', 'status', eb.fn.countAll<number>().as('n')])
		.groupBy(['trigger_kind', 'status'])
		.orderBy('trigger_kind')
		.execute();
	expect(byOutcome).toEqual([
		{ trigger_kind: 'community_sub_gift', status: 'succeeded', n: 10 },
		{ trigger_kind: 'sub_gift', status: 'succeeded', n: 1000 },
	]);
	const delivered = await app.db
		.selectFrom('generations')
		.select((eb) => [eb.fn.count<number>('delivery_seq').distinct().as('n')])
		.executeTakeFirstOrThrow();
	expect(delivered.n).toBe(1010);
	expect(app.fakes.imageModel.prompts).toHaveLength(1010);
}, 120_000);
