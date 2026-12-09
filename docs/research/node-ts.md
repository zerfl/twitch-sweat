# Node 24 native TypeScript, tsconfig, Vitest, Docker

Verified 2026-12-09 by running things locally: Node **24.22.3** (host), `node:24-alpine` = **24.24.0**, TypeScript **7.0.2**, Vitest **5.1.2**, pnpm **10.15.0** (pinned in `package.json` `packageManager`; npm `latest` is 12.x, do not bump as a side effect).

## What Node does

`node src/main.ts` just works: no flag, no warning, `process.features.typescript === 'strip'`. Node blanks out type syntax in place, so line and column numbers in stack traces are exact without source maps. It never typechecks and never reads `tsconfig.json`.

Works: type annotations, `interface`, `type`, `import type`, inline `import { x, type T }`, `as`, `satisfies`, generics, `import.meta.dirname` / `import.meta.filename` / `import.meta.main`, top-level await, `node --watch`, `node --env-file-if-exists=.env`.

Fails at load time with `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` (all confirmed):

- `enum` (use `as const` objects or string unions)
- constructor parameter properties (`constructor(private x: number)`)
- `namespace` with runtime content
- angle-bracket assertions `<T>expr` (use `expr as T`)

Decorators fail too (plain `SyntaxError`, confirmed). Per the Node docs, not re-tested here: `import x = require()`, tsconfig `paths` aliases, `.tsx`, and `.ts` files inside `node_modules` are unsupported as well.

Import rules (confirmed):

- Relative imports need the real extension: `./b.ts`. Both `./b` and `./b.js` fail with `ERR_MODULE_NOT_FOUND`.
- A type imported without `type` fails at runtime: `import { B } from './b.ts'` where `B` is an interface gives "does not provide an export named 'B'". `verbatimModuleSyntax` turns that into a compile error.
- Package imports are unchanged (`import pg from 'pg'`). `package.json` needs `"type": "module"`.

`--experimental-transform-types` would allow enums; do not use it.

## tsconfig (typecheck only)

This exact file typechecks the snippets in the other notes with TypeScript 7.0.2:

```json
{
	"compilerOptions": {
		"target": "esnext",
		"module": "nodenext",
		"lib": ["esnext"],
		"types": ["node"],
		"strict": true,
		"noUncheckedIndexedAccess": true,
		"exactOptionalPropertyTypes": true,
		"noEmit": true,
		"erasableSyntaxOnly": true,
		"verbatimModuleSyntax": true,
		"allowImportingTsExtensions": true,
		"isolatedModules": true,
		"skipLibCheck": true
	},
	"include": ["src", "test", "vitest.config.ts"]
}
```

- `erasableSyntaxOnly` rejects enums, parameter properties, namespaces and `<T>expr`: the compiler enforces what Node needs.
- `allowImportingTsExtensions` requires `noEmit`.
- `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` are optional strictness, not required by Node. With `exactOptionalPropertyTypes`, pass `x || undefined` only to properties typed `T | undefined` (most SDK option types are).
- Use `@types/node@24` (npm `latest` is 26.x, which describes a different runtime).
- TypeScript 7 is the native compiler; the CLI is still `tsc`. Typecheck script: `"typecheck": "tsc --noEmit"`. `tsc --noEmit` over the scratch project took 0.6 s.
- The old `tsx`, `ts-node`, `tslib`, `dotenv` dependencies are unnecessary.

Scripts:

```json
{
	"start": "node src/main.ts",
	"dev": "node --watch --env-file-if-exists=.env src/main.ts",
	"test": "vitest run",
	"typecheck": "tsc --noEmit"
}
```

## Vitest 5

Vitest transforms TypeScript itself; it does not use Node's stripping, so it would happily run an `enum` that production cannot load. The tsconfig above is the guard: always run typecheck alongside tests.

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		include: ['test/**/*.test.ts'],
		globalSetup: ['./test/global-setup.ts'],
		testTimeout: 20_000,
		hookTimeout: 60_000,
	},
});
```

- No `globals`: import `test`, `expect`, `beforeAll`, `inject`, `vi` from `'vitest'`.
- Imports with `.ts` extensions resolve fine in Vitest.
- Test files run in parallel workers by default, each file isolated; tests inside one file run in order.
- `console.log` from passing tests is hidden by default in 5.x; `vitest run --silent=false` shows it.
- globalSetup and `provide`/`inject`: see `db.md`.

## Docker

Corepack **is** still bundled in Node 24 images (`corepack --version` 0.37.0 in `node:24-alpine` and `node:24-slim`, confirmed). Node 25+ no longer ships it (from memory, not re-checked), so pin the major. `corepack enable` then reads `packageManager` from `package.json` and gives pnpm 10.15.0 (confirmed in the container). Both images already have a `node` user (uid 1000).

No build step: the image runs the `.ts` sources.

```dockerfile
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod
COPY src ./src
USER node
CMD ["node", "src/main.ts"]
```

- Use the exec-form `CMD` with `node` directly (not `pnpm start`) so SIGTERM reaches the process and shutdown hooks run; Node as PID 1 ignores signals it has no handler for, so register `SIGTERM`/`SIGINT` handlers (`init: true` in the compose file is an alternative; its behaviour under `docker stack deploy` was not checked).
- `--prod` needs `corepack` to fetch pnpm at build time (network). If that is a problem, `npm i -g pnpm@10.15.0` is the fallback.
- pnpm 10 does not run dependency build scripts unless listed in `pnpm.onlyBuiltDependencies`. Nothing in the runtime set needs one. Testcontainers pulls in `ssh2`/`cpu-features`/`protobufjs` whose scripts get skipped with a warning; it works without them (confirmed), so leave the allow-list empty and drop the old `esbuild` entry once `tsx` is gone.
- Alpine is fine for this stack (`pg` is pure JS, no native modules). `.dockerignore` should keep `node_modules`, `.env`, `data`, `test` out.
- Compose healthcheck without curl: `node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"`. `depends_on` with `condition: service_healthy` works in `docker compose`; `docker stack deploy` ignores `depends_on` (from memory, not re-checked), so the app should retry its first database connection itself either way.
