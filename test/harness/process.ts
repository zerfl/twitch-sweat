import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { onTestFinished } from 'vitest';

const MAIN = fileURLToPath(new URL('../../src/main.ts', import.meta.url));

/** A complete, valid environment with dummy secrets. Override or delete keys per test. */
export function validEnv(overrides: Record<string, string | undefined> = {}): Record<string, string> {
	const env: Record<string, string | undefined> = {
		TWITCH_CLIENT_ID: 'client-id',
		TWITCH_CLIENT_SECRET: 'client-secret',
		TWITCH_ACCESS_TOKEN: 'access-token',
		TWITCH_REFRESH_TOKEN: 'refresh-token',
		TWITCH_BROADCASTER_ID: '12345',
		// The dummy credentials must never reach Twitch.
		TWITCH_ENABLED: 'false',
		OPENAI_API_KEY: 'openai-key',
		OPENAI_MODEL: 'text-model',
		OPENAI_IMAGE_MODEL: 'image-model',
		OPENAI_IMAGES_PER_MINUTE: '5',
		MAX_RETRIES: '3',
		DISCORD_BOT_TOKEN: 'discord-token',
		DISCORD_CHANNELS: '111,222',
		DISCORD_ADMIN_USER_ID: '333',
		// The dummy token must never reach Discord.
		DISCORD_ENABLED: 'false',
		CLOUDFLARE_ACCOUNT_ID: 'cf-account',
		CLOUDFLARE_API_TOKEN: 'cf-token',
		CLOUDFLARE_IMAGES_URL: 'https://images.example.com',
		DATABASE_URL: 'postgres://user:pass@127.0.0.1:1/none',
		HTTP_PORT: '0',
		...overrides,
	};
	return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined));
}

export interface MainProcess {
	/** Parsed JSON log lines written to stdout so far. */
	logs: Record<string, unknown>[];
	stdout(): string;
	stderr(): string;
	waitForLog(predicate: (line: Record<string, unknown>) => boolean): Promise<Record<string, unknown>>;
	signal(signal: NodeJS.Signals): void;
	exited: Promise<number | null>;
}

/** Runs the real entry point (src/main.ts) as a child process with exactly `env`. */
export function runMain(env: Record<string, string>): MainProcess {
	const child = spawn(process.execPath, [MAIN], {
		env: { PATH: process.env.PATH ?? '', ...env },
		stdio: ['ignore', 'pipe', 'pipe'],
	});
	let out = '';
	let err = '';
	const logs: Record<string, unknown>[] = [];
	const waiters = new Set<() => void>();

	let buffered = '';
	child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
		out += chunk;
		buffered += chunk;
		const lines = buffered.split('\n');
		buffered = lines.pop() ?? '';
		for (const line of lines) {
			try {
				logs.push(JSON.parse(line));
			} catch {
				// Not a log line; still visible through stdout().
			}
		}
		for (const wake of waiters) wake();
	});
	child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk));

	const exited = once(child, 'exit').then(([code]) => {
		for (const wake of waiters) wake();
		return code as number | null;
	});
	onTestFinished(async () => {
		if (child.exitCode === null && child.signalCode === null) {
			child.kill('SIGKILL');
			await exited;
		}
	});

	return {
		logs,
		stdout: () => out,
		stderr: () => err,
		signal: (signal) => void child.kill(signal),
		exited,
		waitForLog(predicate) {
			return new Promise((resolve, reject) => {
				const check = () => {
					const found = logs.find(predicate);
					if (found) {
						waiters.delete(check);
						resolve(found);
					} else if (child.exitCode !== null || child.signalCode !== null) {
						waiters.delete(check);
						reject(new Error(`process exited before the expected log line\nstdout: ${out}\nstderr: ${err}`));
					}
				};
				waiters.add(check);
				check();
			});
		},
	};
}
