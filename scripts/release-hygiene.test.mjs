import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname, delimiter} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

// scripts/release-hygiene.sh is run in a temporary git repository that holds
// the gate's two scripts and a minimal package. Label shapes are built from
// parts so this file passes the gate it tests.
const scripts = dirname(fileURLToPath(import.meta.url));
const unit = (n) => 'U' + n;
const env = {
	...process.env,
	PATH: dirname(process.execPath) + delimiter + process.env.PATH,
	GIT_CONFIG_NOSYSTEM: '1',
	GIT_CONFIG_GLOBAL: '/dev/null',
	GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
	GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
};

function git(dir, ...args) {
	const result = spawnSync('git', args, {cwd: dir, env, encoding: 'utf8'});
	assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
	return result.stdout.trim();
}

function commit(dir, files, message) {
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, name)), {recursive: true});
		writeFileSync(join(dir, name), text);
	}
	git(dir, 'add', '-A');
	git(dir, 'commit', '-q', '-m', message);
	return git(dir, 'rev-parse', 'HEAD');
}

// A repository with a base commit and one commit on top; fn gets its path and
// the base commit id.
function withRepo(files, fn) {
	const dir = mkdtempSync(join(tmpdir(), 'ui-hygiene-'));
	try {
		git(dir, 'init', '-q');
		mkdirSync(join(dir, 'scripts'));
		for (const name of ['release-hygiene.sh', 'scrub-internal-ids.py']) copyFileSync(join(scripts, name), join(dir, 'scripts', name));
		const version = '1.0.0';
		const base = commit(dir, {
			'package.json': JSON.stringify({name: 'fixture', version}) + '\n',
			'package-lock.json': JSON.stringify({name: 'fixture', version, lockfileVersion: 3, packages: {'': {name: 'fixture', version}}}) + '\n',
		}, 'Add the fixture package');
		commit(dir, files, 'Add the change');
		return fn(dir, base);
	} finally {
		rmSync(dir, {recursive: true, force: true});
	}
}

function hygiene(dir, args, extraEnv = {}) {
	const result = spawnSync('bash', ['scripts/release-hygiene.sh', ...args, '--skip-gitleaks'], {cwd: dir, env: {...env, ...extraEnv}, encoding: 'utf8'});
	assert.equal(result.error, undefined, String(result.error));
	return result;
}

const clean = {'README.md': '# Fixture\n\nKeeps the row.\n'};

test('a base that resolves passes on a clean change', () => {
	withRepo(clean, (dir, base) => {
		const result = hygiene(dir, ['--base', base]);
		assert.equal(result.status, 0, result.stdout + result.stderr);
		assert.doesNotMatch(result.stdout, /FAIL/);
	});
});

test('a base that does not resolve fails at once and names the base', () => {
	withRepo(clean, (dir) => {
		for (const base of ['origin/missing', 'origin/']) {
			const result = hygiene(dir, ['--base', base]);
			assert.notEqual(result.status, 0, `${base}: ${result.stdout}`);
			assert.ok((result.stdout + result.stderr).includes(`'${base}'`), `${base}: ${result.stdout}${result.stderr}`);
			assert.doesNotMatch(result.stdout, /^ok: /m, `${base}: no check may pass on a range it cannot read`);
		}
	});
});

test('the commit-message check fails when its temporary file cannot be made', () => {
	withRepo(clean, (dir, base) => {
		const result = hygiene(dir, ['--base', base], {TMPDIR: join(dir, 'missing-tmp')});
		assert.notEqual(result.status, 0, result.stdout);
		assert.match(result.stdout, /^FAIL: .*mktemp/m, result.stdout);
	});
});

test('a label in a tracked Markdown or workflow line fails, and a clean one passes', () => {
	const cases = {
		'docs/notes.md': `# Notes\n\nClosed by ${unit('8a')}.\n`,
		'.github/workflows/check.yml': `name: check\n# follows ${unit('8a')}\non: push\n`,
	};
	for (const [name, text] of Object.entries(cases)) {
		withRepo({[name]: text}, (dir, base) => {
			const result = hygiene(dir, ['--base', base]);
			assert.notEqual(result.status, 0, `${name}: ${result.stdout}`);
			assert.ok(result.stdout.includes(`${name}:`), `${name}: ${result.stdout}`);
		});
	}
	withRepo({'docs/notes.md': '# Notes\n\nKeeps the row.\n', '.github/workflows/check.yml': 'name: check\non: push\n'}, (dir, base) => {
		const result = hygiene(dir, ['--base', base]);
		assert.equal(result.status, 0, result.stdout + result.stderr);
	});
});
