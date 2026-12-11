// Makes a release: sets the version in package.json, commits it and tags the commit.
//   pnpm release patch|minor|major|<x.y.z>
// What counts as patch, minor and major is in CLAUDE.md ("Releases").
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const fail = (message: string): never => {
	console.error(message);
	process.exit(1);
};
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();

const level = process.argv[2] ?? '';
const file = new URL('../package.json', import.meta.url);
const text = readFileSync(file, 'utf8');
const current: string = JSON.parse(text).version;
const [major, minor, patch] = current.split('.').map(Number) as [number, number, number];

const next =
	level === 'major'
		? `${major + 1}.0.0`
		: level === 'minor'
			? `${major}.${minor + 1}.0`
			: level === 'patch'
				? `${major}.${minor}.${patch + 1}`
				: /^\d+\.\d+\.\d+$/.test(level)
					? level
					: fail('Usage: pnpm release patch|minor|major|<x.y.z>');

if (git('branch', '--show-current') !== 'main') fail('Releases are made on main.');
if (git('status', '--porcelain') !== '')
	fail('Commit or discard your changes first: a release commit holds only the version.');
if (git('tag', '--list', `v${next}`) !== '') fail(`v${next} already exists.`);
const newer = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true }) > 0;
if (!newer(next, current)) fail(`${next} is not newer than ${current}.`);

writeFileSync(file, text.replace(`"version": "${current}"`, `"version": "${next}"`));
git('commit', '--quiet', '--all', '--message', `chore(release): v${next}`);
git('tag', '--annotate', `v${next}`, '--message', `v${next}`);
console.log(`Released v${next} (was ${current}). Publish it with: git push --follow-tags`);
