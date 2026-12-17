import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

// The publication gate (section 8 of scripts/release-hygiene.sh) runs this
// checker. Every fixture is written to a temporary directory; label shapes are
// built from parts so this file passes the gate it tests.
const checker = join(dirname(fileURLToPath(import.meta.url)), 'scrub-internal-ids.py');
const unit = (n) => 'U' + n;
const drift = (n) => 'SD' + '-' + n;
const id = (...parts) => parts.join('');

function withFiles(files, fn) {
	const dir = mkdtempSync(join(tmpdir(), 'ui-scrub-ids-'));
	try {
		for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
		return fn(dir);
	} finally {
		rmSync(dir, {recursive: true, force: true});
	}
}

function run(args) {
	const result = spawnSync('python3', [checker, ...args], {encoding: 'utf8'});
	// Fail, never skip, when python3 is missing: the gate needs it.
	assert.equal(result.error, undefined, `python3 is required: ${result.error}`);
	assert.doesNotMatch(result.stderr, /Traceback/, result.stderr);
	return result;
}

const check = (dir, names) => run(['--check', ...names.map(name => join(dir, name))]);

test('each new label shape fails the check in comments and strings of every scanned kind', () => {
	const cases = {
		'line-comment.ts': `const a = 1; // closed by ${unit('8a')}\n`,
		'block-comment.ts': `/* see ${drift(2)} */\nconst a = 1;\n`,
		'double-quoted.tsx': `const a = "closed by ${unit(1)}";\n`,
		'single-quoted.ts': `it('${unit(1)}: a test title', () => {});\n`,
		'single-quoted-drift.mjs': `const a = 'see ${drift(3)}';\n`,
		'chained.js': `// ${unit(1)} / ${unit(3)}\n`,
		'comment.py': `x = 1  # unit ${unit(12)}\n`,
		'string.py': `x = 'item ${drift(4)}'\n`,
	};
	withFiles(cases, dir => {
		for (const name of Object.keys(cases)) {
			const result = check(dir, [name]);
			assert.equal(result.status, 1, `${name} must fail:\n${result.stdout}`);
			assert.match(result.stdout, new RegExp(`${name}:1: internal ID:`), name);
			assert.match(result.stdout, /remaining internal IDs: 1\n/, name);
		}
	});
});

test('named false-positive cases pass', () => {
	const text = [
		"const history = [snapshotOf('other 1', T0), snapshotOf('other 2', T1)];",
		'// Rack position 42U, a 1U chassis; USB, UTF-8, U+00E9, UINT32, U2F keys.',
		"const tags = 'SDK-12 USD-3 ISD-4 US-ASCII';",
		'const b64 = "dGVzdFU5YmFzZTY0U0QtMw==";',
		"const hash = 'sha256-9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';",
		`const ${unit(1)} = 1; const value = ${unit(1)} + 1; // a code identifier is not scanned`,
		`const url = \`https://example.invalid/${unit(1)}/${drift(2)}\`; // template literals stay opaque`,
		`const ipsec = t('IKE (Phase 1)'); // the IPsec phase names pass by a narrow exception`,
		'',
	].join('\n');
	withFiles({'negatives.tsx': text}, dir => {
		const result = check(dir, ['negatives.tsx']);
		assert.equal(result.status, 0, result.stdout);
		assert.match(result.stdout, /remaining internal IDs: 0\n/);
	});
});

test('Go and C character literals stay opaque', () => {
	const files = {
		'chars.go': `package x\n\nvar c = '${unit(1)}'\n`,
		'chars.c': `char c = '${drift(2)}';\n`,
	};
	withFiles(files, dir => {
		const before = Object.keys(files).map(name => readFileSync(join(dir, name)));
		const result = check(dir, Object.keys(files));
		assert.equal(result.status, 0, result.stdout);
		run(['--apply', ...Object.keys(files).map(name => join(dir, name))]);
		Object.keys(files).forEach((name, i) => assert.deepEqual(readFileSync(join(dir, name)), before[i], name));
	});
});

test('a lone apostrophe keeps the rest of its line opaque and does not break later lines', () => {
	const text = [
		`export const Hint = () => <p>Don't stop ${unit(1)} here</p>;`,
		"const re = /it's/;",
		`// later comment ${unit(2)}`,
		'',
	].join('\n');
	withFiles({'apostrophe.tsx': text}, dir => {
		const result = check(dir, ['apostrophe.tsx']);
		assert.equal(result.status, 1, result.stdout);
		assert.match(result.stdout, /apostrophe\.tsx:3: internal ID:/);
		assert.match(result.stdout, /remaining internal IDs: 1\n/);
	});
});

test('--apply rewrites every label shape inside a single-quoted string', () => {
	const files = {'title.test.ts': `it('${unit(1)}: Phase 1 lifetime is kept', () => {});\n`};
	withFiles(files, dir => {
		run(['--apply', join(dir, 'title.test.ts')]);
		assert.equal(readFileSync(join(dir, 'title.test.ts'), 'utf8'), `it('lifetime is kept', () => {});\n`);
	});
});

const testCase = id('XY', '-E2E-', '07');
const shapes = {
	'test-case': testCase,
	'test-case-range': id('XY', '-E2E-', '01..06'),
	'test-case-run': id('XY', '-E2E-', 'R2'),
	stage: id('Stage ', '3.4'),
	'ui-task': id('UI-', 'MON-', '12'),
	acceptance: id('AC', '-', '08'),
	'acceptance-list': id('AC', '-', '01/02'),
	gateway: id('GW', '-', '6'),
	finding: id('F-', 'NET', '-1'),
	'suite-case': id('LX-', 'READ', '-3'),
	suite: id('LX-', 'CONTRACT'),
	'use-case': id('UC', '-', '8'),
};

test('each patterned label shape fails in a line comment, a block comment and both string quotes', () => {
	for (const [shape, label] of Object.entries(shapes)) {
		const cases = {
			[`${shape}-line.ts`]: `const a = 1; // checked by ${label}\n`,
			[`${shape}-block.ts`]: `/* checked by ${label} */\nconst a = 1;\n`,
			[`${shape}-double.tsx`]: `const a = "checked by ${label}";\n`,
			[`${shape}-single.test.ts`]: `it('${label}: a test title', () => {});\n`,
		};
		withFiles(cases, dir => {
			for (const name of Object.keys(cases)) {
				const result = check(dir, [name]);
				assert.equal(result.status, 1, `${name} must fail:\n${result.stdout}`);
				assert.match(result.stdout, /remaining internal IDs: 1\n/, name);
			}
		});
	}
});

test('the IPsec phase names pass, and only in their own shape', () => {
	const pass = [
		`<Typography>{t('IKE (Phase 1)')}</Typography>`,
		`<ValueBunch name={t('ESP (Phase 2)')}>`,
		`param_desc={{description: 'Phase 1 SA lifetime in seconds (default 28800)'}}`,
		`param_desc={{description: "Phase 2 SA lifetime in seconds (default 3600)"}}`,
	];
	const fail = [
		`const a = t('IKE (Phase 2)');`,
		`const a = t('ESP (Phase 1)');`,
		`const a = 'IKE Phase 1';`,
		`const a = '(Phase 1)';`,
		`const a = 'Phase 3 SA lifetime';`,
		`const a = "Phase 1 of the rollout";`,
		`const a = t('IKE (Phase 1) after Phase 4');`,
	];
	withFiles({'pass.tsx': pass.join('\n') + '\n'}, dir => {
		const result = check(dir, ['pass.tsx']);
		assert.equal(result.status, 0, result.stdout);
	});
	fail.forEach((line, i) => {
		withFiles({[`fail-${i}.tsx`]: line + '\n'}, dir => {
			const result = check(dir, [`fail-${i}.tsx`]);
			assert.equal(result.status, 1, `${line} must fail:\n${result.stdout}`);
		});
	});
});

test('product terms next to the new shapes pass', () => {
	const text = [
		'// Stage 2 copies the build output; Tier-1.5 routing; MAC-12 is a port name.',
		"const header = 'X-E2E-Session'; const proto = 'RSVP-E2E-IGNORE(134)';",
		`const quirk = '${id('LX-', 'EP-', 'DEFAULTS')}'; // defined in the upstream suite's table`,
		'const enc = "UTF-8, SHA-256, TEST-NET-3";',
		'',
	].join('\n');
	withFiles({'terms.tsx': text}, dir => {
		const result = check(dir, ['terms.tsx']);
		assert.equal(result.status, 0, result.stdout);
	});
});

test('--text reads every line whole, as prose such as a commit message', () => {
	const files = {
		'dirty.txt': `Keep the row\n\nDon't drop it (${testCase} said so).\n`,
		'clean.txt': "Keep the row\n\nDon't drop it.\n",
	};
	withFiles(files, dir => {
		const dirty = run(['--check', '--text', join(dir, 'dirty.txt')]);
		assert.equal(dirty.status, 1, dirty.stdout);
		assert.match(dirty.stdout, /dirty\.txt:3: internal ID:/);
		assert.match(dirty.stdout, /remaining internal IDs: 1\n/);
		const clean = run(['--check', '--text', join(dir, 'clean.txt')]);
		assert.equal(clean.status, 0, clean.stdout);
	});
});

const gapFile = (row) => JSON.stringify({kind: 'PinnedProducerContractGaps', gaps: [{model: 'general', surface: 'GET /version', reason: 'Plain text.', status: 'DECLARED', ...row}]}, null, 2) + '\n';

test('every string value of a contract-gap file is checked', () => {
	const files = {
		'clean.json': gapFile({}),
		'reason.json': gapFile({reason: `Closed by unit ${unit('0b')}.`}),
		'surface.json': gapFile({surface: `GET /version (${drift(2)})`}),
	};
	withFiles(files, dir => {
		assert.equal(check(dir, ['clean.json']).status, 0);
		const reason = check(dir, ['reason.json']);
		assert.equal(reason.status, 1, reason.stdout);
		assert.match(reason.stdout, /reason\.json:gaps\[0\]\.reason: internal ID:/);
		const surface = check(dir, ['surface.json']);
		assert.equal(surface.status, 1, surface.stdout);
		assert.match(surface.stdout, /surface\.json:gaps\[0\]\.surface: internal ID:/);
	});
});

test('a JSON file is never rewritten and one that does not parse fails', () => {
	const files = {'reason.json': gapFile({reason: `Closed by unit ${unit('0b')}.`}), 'broken.json': '{"gaps": [\n'};
	withFiles(files, dir => {
		const before = readFileSync(join(dir, 'reason.json'));
		run(['--apply', join(dir, 'reason.json')]);
		assert.deepEqual(readFileSync(join(dir, 'reason.json')), before);
		const broken = check(dir, ['broken.json']);
		assert.equal(broken.status, 1, broken.stdout);
		assert.match(broken.stdout, /broken\.json: cannot parse JSON/);
	});
});

test('the checker passes its own check', () => {
	const result = run(['--check', checker]);
	assert.equal(result.status, 0, result.stdout);
});
