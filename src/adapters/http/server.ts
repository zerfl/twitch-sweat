import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Logger } from 'pino';
import type { Core } from '../../core/core.ts';
import { attachWebSocket } from './websocket.ts';

export interface HttpServerOptions {
	core: Core;
	port: number;
	host?: string;
	logger: Logger;
	/** See `WebSocketOptions`. */
	wsPingIntervalMs?: number;
}

export interface HttpServer {
	port: number;
	close(): Promise<void>;
}

interface Reply {
	status: number;
	body: unknown;
}

type Handler = (core: Core, url: URL) => Promise<Reply>;

// Add routes here. Keys are `METHOD /path`.
const routes: Record<string, Handler> = {
	'GET /health': async (core) => {
		const health = await core.health();
		const ok = health.database === 'up';
		return { status: ok ? 200 : 503, body: { status: ok ? 'ok' : 'unavailable', ...health } };
	},
};

export async function startHttpServer({
	core,
	port,
	host,
	logger,
	wsPingIntervalMs = 30_000,
}: HttpServerOptions): Promise<HttpServer> {
	const handle = async (req: IncomingMessage, res: ServerResponse) => {
		const url = new URL(req.url ?? '/', 'http://localhost');
		const handler = routes[`${req.method} ${url.pathname}`];
		let reply: Reply;
		try {
			reply = handler ? await handler(core, url) : { status: 404, body: { error: 'not_found' } };
		} catch (err) {
			logger.error({ err, path: url.pathname }, 'http request failed');
			reply = { status: 500, body: { error: 'internal_error' } };
		}
		res.writeHead(reply.status, { 'content-type': 'application/json' });
		res.end(JSON.stringify(reply.body));
	};

	const server = createServer((req, res) => void handle(req, res));
	const webSocket = attachWebSocket(server, { feed: core.sweatlingFeed, logger, pingIntervalMs: wsPingIntervalMs });
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, host, resolve);
	});
	const bound = (server.address() as AddressInfo).port;
	logger.info({ port: bound }, 'http server listening');

	return {
		port: bound,
		close: () =>
			new Promise<void>((resolve, reject) => {
				server.close((err) => (err ? reject(err) : resolve()));
				webSocket.close();
				server.closeAllConnections();
			}),
	};
}
