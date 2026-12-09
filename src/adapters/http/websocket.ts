import type { Server } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Logger } from 'pino';
import { WebSocketServer, type WebSocket } from 'ws';
import type { SweatlingFeed } from '../../core/sweatling-feed.ts';

export interface WebSocketOptions {
	feed: SweatlingFeed;
	logger: Logger;
	/** A client that has not answered one ping by the next is dropped. */
	pingIntervalMs: number;
}

const PATH = '/ws';

/** Serves the Sweatling feed on `/ws` of an HTTP server. Read-only: whatever clients send is discarded. */
export function attachWebSocket(server: Server, { feed, logger, pingIntervalMs }: WebSocketOptions): { close(): void } {
	const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
	const answered = new WeakSet<WebSocket>();

	const refuse = (socket: Duplex, status: string) => {
		socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
	};

	server.on('upgrade', (req, socket, head) => {
		const url = new URL(req.url ?? '/', 'http://localhost');
		if (url.pathname !== PATH) return refuse(socket, '404 Not Found');
		const cursor = url.searchParams.get('after');
		// 15 digits stay exact as a JS number.
		if (cursor !== null && !/^\d{1,15}$/.test(cursor)) return refuse(socket, '400 Bad Request');
		const after = cursor === null ? null : Number(cursor);

		sockets.handleUpgrade(req, socket, head, (client) => {
			answered.add(client);
			client.on('pong', () => answered.add(client));
			client.on('error', (err) => logger.debug({ err }, 'websocket client error'));
			const follower = feed.follow(after, (message) => {
				if (client.readyState === client.OPEN) client.send(JSON.stringify(message));
			});
			client.on('close', follower.stop);
			follower.caughtUp.catch((err) => {
				logger.error({ err }, 'websocket replay failed');
				client.close(1011, 'replay failed');
			});
		});
	});

	const pinger = setInterval(() => {
		for (const client of sockets.clients) {
			if (!answered.delete(client)) client.terminate();
			else client.ping();
		}
	}, pingIntervalMs);
	pinger.unref();

	return {
		close() {
			clearInterval(pinger);
			for (const client of sockets.clients) client.terminate();
			sockets.close();
		},
	};
}
