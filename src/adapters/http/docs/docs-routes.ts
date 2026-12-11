// The documentation the bot serves about itself: the reference page, the OpenAPI document, the client
// library and the examples. Files next to this one are served with {{API_URL}} and {{WS_URL}} filled in.
import { readFileSync } from 'node:fs';
import type { Reply, Route } from '../route.ts';
import { notFound } from '../route.ts';
import { feedExamples, openApiDocument } from './openapi.ts';

const SCALAR = 'https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.88.0';

const file = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');

const guide = file('guide.md');
const client = file('sweatling-client.js');

/** Browser examples: each is one HTML file, served live and openable in StackBlitz. */
export const browserExamples: Record<string, { title: string; html: string }> = {
	'live-wall': { title: 'Sweatling live wall', html: file('examples/live-wall.html') },
	gallery: { title: 'Sweatling gallery', html: file('examples/gallery.html') },
	user: { title: 'Sweatling person lookup', html: file('examples/user.html') },
	stats: { title: 'Sweatling stats', html: file('examples/stats.html') },
};

/** Node examples, served as they are to be downloaded. */
export const nodeExamples: Record<string, string> = {
	'follow.mjs': file('examples/follow.mjs'),
	'download.mjs': file('examples/download.mjs'),
};

const escapeHtml = (text: string) =>
	text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const html = (body: string): Reply => ({ status: 200, body, contentType: 'text/html; charset=utf-8' });
const javascript = (body: string): Reply => ({ status: 200, body, contentType: 'text/javascript; charset=utf-8' });

const referencePage = `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1" />
		<title>Sweatling API</title>
	</head>
	<body>
		<div id="app"></div>
		<script src="${SCALAR}"></script>
		<script>
			Scalar.createApiReference('#app', {
				url: '/openapi.json',
				hideClientButton: true,
				showDeveloperTools: 'never',
				defaultHttpClient: { targetKey: 'js', clientKey: 'fetch' },
			});
		</script>
	</body>
</html>
`;

// Vite serves index.html as it is; StackBlitz's own static template does not run module scripts.
const stackblitzPackage = JSON.stringify(
	{
		name: 'sweatling-example',
		private: true,
		scripts: { dev: 'vite', start: 'vite' },
		devDependencies: { vite: '^7.0.0' },
	},
	null,
	2,
);

/** A page that opens the example as a StackBlitz project: their POST API takes the files as form fields. */
function stackblitzPage(title: string, source: string): string {
	const field = (name: string, value: string) =>
		`<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}" />`;
	return `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<title>Opening ${escapeHtml(title)} in StackBlitz…</title>
	</head>
	<body>
		<form method="post" action="https://stackblitz.com/run?file=index.html">
			${field('project[title]', title)}
			${field('project[description]', 'An example for the Sweatling API. Edit index.html and the preview updates.')}
			${field('project[template]', 'node')}
			${field('project[files][package.json]', stackblitzPackage)}
			${field('project[files][index.html]', source)}
			<button>Open ${escapeHtml(title)} in StackBlitz</button>
		</form>
		<script>
			document.forms[0].submit();
		</script>
	</body>
</html>
`;
}

/** `publicUrl` is read on every request: the server only knows its own port once it listens. */
export function docsRoutes(publicUrl: () => string): Route[] {
	const fill = (text: string) => {
		const url = publicUrl().replace(/\/+$/, '');
		return text.replaceAll('{{API_URL}}', url).replaceAll('{{WS_URL}}', url.replace(/^http/, 'ws'));
	};
	const reference = async () => html(referencePage);

	return [
		{ path: '/', handler: reference },
		{ path: '/docs', handler: reference },
		{
			path: '/openapi.json',
			handler: async () => {
				const messages = feedExamples.map((message) => JSON.stringify(message)).join('\n');
				return {
					status: 200,
					body: openApiDocument(fill('{{API_URL}}'), fill(guide.replace('{{FEED_EXAMPLES}}', messages))),
				};
			},
		},
		{ path: '/sweatling-client.js', handler: async () => javascript(fill(client)) },
		{
			path: '/examples/:name',
			handler: async (_core, { params }) => {
				const browser = browserExamples[params.name!];
				if (browser) return html(fill(browser.html));
				const node = nodeExamples[params.name!];
				return node === undefined ? notFound : javascript(fill(node));
			},
		},
		{
			path: '/examples/:name/stackblitz',
			handler: async (_core, { params }) => {
				const example = browserExamples[params.name!];
				return example ? html(stackblitzPage(example.title, fill(example.html))) : notFound;
			},
		},
	];
}
