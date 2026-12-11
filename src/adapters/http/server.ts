import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Logger } from 'pino';
import type { Core } from '../../core/core.ts';
import { attachWebSocket } from './websocket.ts';
import { findRoute, notFound, type Reply, type Route } from './route.ts';
import { sweatlingRoutes } from './sweatling-routes.ts';
import { statsRoutes } from './stats-routes.ts';
import { docsRoutes } from './docs/docs-routes.ts';
import { VERSION } from '../../version.ts';

export interface HttpServerOptions {
	core: Core;
	port: number;
	host?: string;
	logger: Logger;
	/** Where clients reach this server, as the documentation states it. Default: the address it listens on. */
	publicUrl?: string | undefined;
	/** See `WebSocketOptions`. */
	wsPingIntervalMs?: number;
}

export interface HttpServer {
	port: number;
	close(): Promise<void>;
}

// Add routes here, or a list of them from a file of their own. Each must be described in docs/openapi.ts.
export const apiRoutes: Route[] = [
	{
		path: '/health',
		handler: async (core) => {
			const health = await core.health();
			const ok = health.database === 'up';
			return { status: ok ? 200 : 503, body: { status: ok ? 'ok' : 'unavailable', version: VERSION, ...health } };
		},
	},
	...sweatlingRoutes,
	...statsRoutes,
];

// Public and read-only: any website may read it.
const CORS = {
	'access-control-allow-origin': '*',
	'access-control-allow-methods': 'GET, HEAD, OPTIONS',
	'access-control-allow-headers': '*',
};

export async function startHttpServer({
	core,
	port,
	host,
	logger,
	publicUrl,
	wsPingIntervalMs = 30_000,
}: HttpServerOptions): Promise<HttpServer> {
	let address = publicUrl;
	const routes = [...apiRoutes, ...docsRoutes(() => address!)];

	const handle = async (req: IncomingMessage, res: ServerResponse) => {
		const url = new URL(req.url ?? '/', 'http://localhost');
		if (req.method === 'OPTIONS') {
			res.writeHead(204, { ...CORS, 'access-control-max-age': '86400' });
			res.end();
			return;
		}
		if (req.method !== 'GET' && req.method !== 'HEAD') {
			res.writeHead(405, { ...CORS, allow: 'GET, HEAD, OPTIONS', 'content-type': 'application/json' });
			res.end(JSON.stringify({ error: 'method_not_allowed' }));
			return;
		}
		const found = findRoute(routes, url.pathname);
		let reply: Reply;
		try {
			reply = found ? await found.route.handler(core, { params: found.params, query: url.searchParams }) : notFound;
		} catch (err) {
			logger.error({ err, path: url.pathname }, 'http request failed');
			reply = { status: 500, body: { error: 'internal_error' } };
		}
		res.writeHead(reply.status, { ...CORS, 'content-type': reply.contentType ?? 'application/json' });
		res.end(reply.contentType ? (reply.body as string) : JSON.stringify(reply.body));
	};

	const server = createServer((req, res) => void handle(req, res));
	const webSocket = attachWebSocket(server, { feed: core.sweatlingFeed, logger, pingIntervalMs: wsPingIntervalMs });
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, host, resolve);
	});
	const bound = (server.address() as AddressInfo).port;
	address ??= `http://${host ?? 'localhost'}:${bound}`;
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
