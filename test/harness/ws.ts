import { onTestFinished } from 'vitest';
import WebSocket from 'ws';

export interface WsMessage {
	type: string;
	[field: string]: unknown;
}

export interface WsClient {
	/** Everything the server sent, oldest first. */
	messages: WsMessage[];
	/** `seq` of every Sweatling message, oldest first. */
	seqs(): number[];
	/** Resolves once `count` Sweatling messages have arrived. */
	received(count: number): Promise<void>;
	/** Resolves once everything the server had sent by now has arrived. */
	sync(): Promise<void>;
	/** Sends raw text to the server. */
	send(text: string): void;
	/** Resolves with the close code once the server drops the connection. */
	closed: Promise<number>;
	close(): void;
}

export interface WsConnectOptions {
	/** Last delivery sequence seen. */
	after?: number | string;
	/** False plays a dead client that never answers pings. */
	answerPings?: boolean;
}

/** Connects as a client would. Resolves once the server says it is live; rejects when it refuses or drops the connection first. */
export function connectWs(baseUrl: string, { after, answerPings = true }: WsConnectOptions = {}): Promise<WsClient> {
	const url = baseUrl.replace(/^http/, 'ws') + '/ws' + (after === undefined ? '' : `?after=${after}`);
	const socket = new WebSocket(url, { autoPong: answerPings });
	onTestFinished(() => socket.terminate());

	const closed = Promise.withResolvers<number>();
	closed.promise.catch(() => {});
	let onMessage = () => {};
	const client: WsClient = {
		messages: [],
		received: (count) =>
			new Promise<void>((resolve) => {
				onMessage = () => client.seqs().length >= count && resolve();
				onMessage();
			}),
		seqs: () => client.messages.filter((m) => m.type === 'sweatling').map((m) => m.seq as number),
		sync: () =>
			new Promise<void>((resolve, reject) => {
				socket.once('pong', () => resolve());
				socket.ping(undefined, undefined, (err) => err && reject(err));
			}),
		send: (text) => socket.send(text),
		closed: closed.promise,
		close: () => socket.close(),
	};

	return new Promise<WsClient>((resolve, reject) => {
		socket.on('message', (data) => {
			const message = JSON.parse(data.toString()) as WsMessage;
			client.messages.push(message);
			onMessage();
			if (message.type === 'live') resolve(client);
		});
		socket.on('unexpected-response', (_req, res) => reject(new Error(`refused with HTTP ${res.statusCode}`)));
		socket.on('error', reject);
		socket.on('close', (code) => {
			closed.resolve(code);
			reject(new Error(`closed with ${code} before going live`));
		});
	});
}
