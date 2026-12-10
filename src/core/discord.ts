import type { Logger } from 'pino';
import type { Announcements } from './announcements.ts';
import type { BotAdmins } from './bot-admins.ts';
import type { CommandInvocations } from './command-invocations.ts';
import type { FinishedGeneration, GenerationListener, GenerationService } from './generation/service.ts';
import { thankedFor } from './generation/subscription.ts';
import type { Discord } from './ports.ts';

/** A private message to the bot, as plain data. The Discord adapter builds these; tests build them by hand. */
export interface DiscordDm {
	/** Discord user ID of the sender. */
	authorId: string;
	text: string;
}

export interface DiscordInterfaceDeps {
	discord: Discord;
	channelIds: string[];
	operatorId: string;
	generations: GenerationService;
	botAdmins: BotAdmins;
	announcements: Announcements;
	commandInvocations: CommandInvocations;
	logger: Logger;
}

/** Everything the bot does on Discord: Announcements in the channels and the Operator's private commands. */
export interface DiscordInterface {
	handleDm(dm: DiscordDm): Promise<void>;
	/** Posts a succeeded Generation to the channels and tells the Operator how their own ones ended. */
	announce: GenerationListener;
}

const unable = (name: string) => `Unable to generate image for ${name}`;

const optedOut = (name: string) => `${name} has opted out of Sweatlings.`;

const noSuchUser = (name: string) => `There is no Twitch user named ${name.replace(/^@/, '')}.`;

function announcement({ trigger, subjectName }: FinishedGeneration, imageUrl: string): string {
	if (trigger.kind === 'manual' && trigger.source === 'twitch' && trigger.requester) {
		return `@${trigger.requester.displayName} requested generation for \`${subjectName}\`. Here's the sweatling: ${imageUrl}`;
	}
	if (trigger.kind === 'manual') {
		// Operator-issued ones make up for missed subs, so they read like one.
		return `Thank you \`${subjectName}\` for subscribing. Here's your sweatling: ${imageUrl}`;
	}
	const name = trigger.recipient?.login ?? subjectName;
	return `Thank you \`${name}\` for ${thankedFor(trigger)}. Here's your sweatling: ${imageUrl}`;
}

export function createDiscordInterface({
	discord,
	channelIds,
	operatorId,
	generations,
	botAdmins,
	announcements,
	commandInvocations,
	logger,
}: DiscordInterfaceDeps): DiscordInterface {
	const tellOperator = (text: string) =>
		discord.dm(operatorId, text).catch((err) => logger.error({ err }, 'discord reply to the Operator not sent'));

	const commands: Record<string, (args: string) => Promise<unknown>> = {
		async '!announce'(text) {
			if (!text) return tellOperator('Please provide an announcement.');
			await tellOperator(`Announcing: ${text}`);
			await postToChannels(text);
		},
		// Replies for the ones that start come from `announce`, each as it finishes.
		async '!generateimage'(args) {
			const names = args.split(/\s+/).filter(Boolean);
			if (names.length === 0) return tellOperator('Usage: !generateimage <name> [name…]');
			// Submitting only records and queues, so the Generations still run side by side.
			for (const name of names) {
				try {
					const submission = await generations.submit({
						kind: 'manual',
						source: 'discord',
						name,
						style: null,
						requester: null,
					});
					if (submission.status === 'skipped') await tellOperator(optedOut(name));
				} catch (err) {
					logger.error({ err, name }, 'manual generation not started');
					await tellOperator(unable(name));
				}
			}
		},
		async '!addadmin'(args) {
			const name = args.split(/\s+/)[0];
			if (!name) return tellOperator('Usage: !addadmin <name>');
			const result = await botAdmins.add({ kind: 'operator' }, name);
			switch (result.outcome) {
				case 'added':
					return tellOperator(`${result.user.displayName} is now a Bot Admin.`);
				case 'already_admin':
					return tellOperator(`${result.user.displayName} is already a Bot Admin.`);
				case 'unknown_user':
				case 'not_allowed':
					return tellOperator(noSuchUser(name));
			}
		},
		async '!deladmin'(args) {
			const name = args.split(/\s+/)[0];
			if (!name) return tellOperator('Usage: !deladmin <name>');
			const result = await botAdmins.remove({ kind: 'operator' }, name);
			switch (result.outcome) {
				case 'removed':
					return tellOperator(`${result.user.displayName} is no longer a Bot Admin.`);
				case 'not_admin':
					return tellOperator(`${result.user.displayName} is not a Bot Admin.`);
				case 'is_broadcaster':
					return tellOperator('The Broadcaster is always a Bot Admin.');
				case 'unknown_user':
				case 'not_allowed':
					return tellOperator(noSuchUser(name));
			}
		},
	};

	// Side by side: a slow or unreachable channel must not keep the others waiting.
	const postToChannels = async (
		text: string,
		told?: (channelId: string, status: 'sent' | 'failed') => Promise<void>,
	) => {
		await Promise.all(
			channelIds.map(async (channelId) => {
				const status = await discord.post(channelId, text).then(
					() => 'sent' as const,
					(err) => {
						logger.error({ err, channelId }, 'discord channel message not sent');
						return 'failed' as const;
					},
				);
				await told?.(channelId, status);
			}),
		);
	};

	return {
		async handleDm({ authorId, text }) {
			const [, name = '', args = ''] = /^(\S*)\s*([\s\S]*)$/.exec(text.trim()) ?? [];
			const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
			// ticket-14
			if (command) {
				await commandInvocations.record({
					command: name.slice(1),
					source: 'discord',
					callerUserId: null,
					callerDiscordId: authorId,
					permitted: authorId === operatorId,
				});
			}
			if (authorId !== operatorId) {
				await discord
					.dm(authorId, `This communication channel is not monitored. Please contact <@${operatorId}> directly.`)
					.catch((err) => logger.error({ err, authorId }, 'discord reply not sent'));
				return;
			}
			if (!command) {
				await tellOperator('Unknown command.');
				return;
			}
			await command(args);
		},
		async announce(generation) {
			const { trigger, subjectName, result } = generation;
			if (result.status === 'succeeded') {
				await postToChannels(announcement(generation, result.imageUrl), (channelId, status) =>
					announcements.record(generation.id, 'discord', status, channelId),
				);
			}
			if (trigger.kind === 'manual' && trigger.source === 'discord') {
				if (result.status === 'succeeded') {
					await tellOperator(`Here's the sweatling for \`${subjectName}\`: ${result.imageUrl}`);
				} else {
					await tellOperator(result.status === 'skipped' ? optedOut(subjectName) : unable(subjectName));
				}
			}
		},
	};
}
