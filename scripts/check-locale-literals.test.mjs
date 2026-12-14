import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';

// Loaded per case, so that every case reports its own result.
const load = () => import('./check-locale-literals.mjs');

const TABLE = 'src/components/table/ExampleTable.tsx';
const MENU = 'src/types/menu.ts';
const catalogue = {Port: 'Port', Name: 'Name', 'Info Rate': 'Info Rate', '(Committed)': '(Committed)', Traffic: 'Traffic', Close: 'Close'};
const columns = body => `import {t} from 'i18next';\nexport const cols = [\n${body}\n];\n`;

async function gate(sources, {baseline = {}, allowlist = {}} = {}) {
	const {evaluate} = await load();
	return evaluate({sources: sources.map(([file, text]) => ({file, text})), catalogue, baseline, allowlist});
}
const kinds = result => result.problems.map(p => p.kind);

test('a new column header literal with no key fails and says where and what to do', async () => {
	const result = await gate([[TABLE, columns("\t{data_key: 'port', header: 'Port'},\n\t{data_key: 'zone', header: 'Zone'},")]]);
	assert.deepEqual(kinds(result), ['new']);
	const [problem] = result.problems;
	assert.equal(problem.file, TABLE);
	assert.equal(problem.line, 4);
	assert.equal(problem.shape, 'header');
	assert.equal(problem.text, 'Zone');
	assert.match(problem.message, /^src\/components\/table\/ExampleTable\.tsx:4 /);
	assert.match(problem.message, /"Zone"/);
	assert.match(problem.message, /en, ko and ja/);
	assert.match(problem.message, /locale-literal-allowlist\.json/);
});

test('a column header literal that is a key passes', async () => {
	assert.deepEqual((await gate([[TABLE, columns("\t{data_key: 'port', header: 'Port'},")]])).problems, []);
});

test('a column tooltip literal with no key fails', async () => {
	const result = await gate([[TABLE, columns("\t{data_key: 'port', header: 'Port', tooltip: 'Listening port of the service'},")]]);
	assert.deepEqual(kinds(result), ['new']);
	assert.equal(result.problems[0].shape, 'tooltip');
});

test('header and tooltip written as t() pass; the key of each t() call is checked', async () => {
	assert.deepEqual((await gate([[TABLE, columns("\t{data_key: 'port', header: t('Port'), tooltip: t('Name')},")]])).problems, []);
	const result = await gate([[TABLE, columns("\t{data_key: 'port', header: t('Port number')},")]]);
	assert.deepEqual(kinds(result), ['new']);
	assert.equal(result.problems[0].shape, 't');
	assert.equal(result.problems[0].text, 'Port number');
});

test('an object without data_key is not a column definition', async () => {
	assert.deepEqual((await gate([[TABLE, "export const action = {label: 'x', header: 'Zone', tooltip: 'Not a column'};\n"]])).problems, []);
});

test('a template built only from t() parts passes; fixed words in a template fail', async () => {
	assert.deepEqual((await gate([[TABLE, columns("\t{data_key: 'rate', header: `${t('Info Rate')}\\n${t('(Committed)')}`},")]])).problems, []);
	const result = await gate([[TABLE, columns('\t{data_key: \'status\', header: \'Port\', tooltip: `Warns ${DAYS} days before expiry`},')]]);
	assert.deepEqual(kinds(result), ['new']);
	assert.equal(result.problems[0].text, 'Warns ${…} days before expiry');
	assert.match(result.problems[0].message, /\{\{value\}\}/);
});

test('a value that is neither a literal, a template nor t() of a literal cannot be verified and is never accepted by the baseline', async () => {
	const variable = columns("\t{data_key: 'port', header: label},");
	const call = columns("\t{data_key: 'port', header: 'Port', tooltip: describe('port')},");
	const spread = columns("\t{data_key: 'port', ...common},");
	const dynamicT = columns("\t{data_key: 'port', header: t(key)},");
	for (const source of [variable, call, spread, dynamicT]) {
		const result = await gate([[TABLE, source]], {baseline: {[TABLE]: {header: {label: 1}}}});
		assert.ok(kinds(result).includes('unverifiable'), source);
		assert.match(result.problems.find(p => p.kind === 'unverifiable').message, /cannot verify: use a literal key or t\('\.\.\.'\)/);
	}
});

test('a menu name with no key fails and the message asks for a key, not for t()', async () => {
	const source = "export const MENU_LIST = [{name: 'Traffic', path: 'traffic', items: [{name: 'Rules', path: 'lb'}]}];\n";
	const result = await gate([[MENU, source]]);
	assert.deepEqual(kinds(result), ['new']);
	const [problem] = result.problems;
	assert.equal(problem.shape, 'menu');
	assert.equal(problem.text, 'Rules');
	assert.match(problem.message, /add .*key/i);
	assert.doesNotMatch(problem.message, /t\(/);
});

test('a menu name must stay a plain literal', async () => {
	const result = await gate([[MENU, "export const MENU_LIST = [{name: t('Traffic'), path: 'traffic'}, {name: NAME, path: 'x'}];\n"]]);
	assert.deepEqual(kinds(result), ['unverifiable', 'unverifiable']);
	for (const problem of result.problems) assert.doesNotMatch(problem.message, /t\(/);
});

test('name properties outside the menu file are not menu names', async () => {
	assert.deepEqual((await gate([[TABLE, "export const field = {name: 'start_datetime'};\n"]])).problems, []);
});

test('JSX text with no key fails; text with a key passes', async () => {
	const result = await gate([[TABLE, 'export const A = () => (\n\t<p>\n\t\tClose\n\t</p>\n);\nexport const B = () => <p>Error   Code:</p>;\n']]);
	assert.deepEqual(kinds(result), ['new']);
	assert.equal(result.problems[0].shape, 'jsx-text');
	assert.equal(result.problems[0].text, 'Error Code:');
	assert.equal(result.problems[0].line, 6);
});

test('the resource name given to an error helper needs a key, also through a conditional callee', async () => {
	const PAGE = 'src/pages/ExamplePage.tsx';
	const source = [
		"showAddError('load balancer rule', error);",
		"showDeleteError('Port', error);",
		"(initial ? showUpdateError : showAddError)('JWT auth profile', text);",
		'showUpdateError(resourceName, error);',
		"showSaveError('not a resource name', error);",
		"showErrorPopup('not a resource name either', error);",
		'showCreateError(`template name`, error);',
	].join('\n');
	const result = await gate([[PAGE, source]]);
	assert.deepEqual(kinds(result), ['new', 'new', 'new']);
	assert.deepEqual(
		result.problems.map(p => [p.line, p.shape, p.text]),
		[
			[1, 'resource', 'load balancer rule'],
			[3, 'resource', 'JWT auth profile'],
			[7, 'resource', 'template name'],
		],
	);
	assert.match(result.problems[0].message, /^src\/pages\/ExamplePage\.tsx:1 resource "load balancer rule"/);
	assert.match(result.problems[0].message, /en, ko and ja/);
});

test('every value of a same-file lookup map passed to t() needs a key', async () => {
	const PANEL = 'src/components/panel/ExamplePanel.tsx';
	const source = ["const NAMES = {port: 'Port', zone: 'Zone'};", 'export const name = (k: string) => t(NAMES[k]);'].join('\n');
	const result = await gate([[PANEL, source]]);
	assert.deepEqual(
		result.problems.map(p => [p.kind, p.line, p.shape, p.text]),
		[['new', 2, 'map', 'Zone']],
	);
	assert.match(result.problems[0].message, /^src\/components\/panel\/ExamplePanel\.tsx:2 map "Zone": no key/);
	assert.match(result.problems[0].message, /en, ko and ja/);
	assert.deepEqual((await gate([[PANEL, "const NAMES = {port: 'Port', name: 'Name'} as const;\nexport const name = (k: 'port' | 'name') => t(NAMES[k]);\n"]])).problems, []);
});

test('a lookup map is also read through .label, ?.label, a ?? fallback and the branches of a conditional', async () => {
	const CELL = 'src/components/element/ExampleCell.tsx';
	const source = [
		"const STATES = {R: {label: 'Port', icon: Run}, Z: {label: 'Zombie', icon: Dead}};",
		'export const a = (v: string) => t(STATES[v as keyof typeof STATES]?.label);',
		"export const b = (v: 'R' | 'Z') => t(STATES[v].label);",
		"const MODES: Record<number, string> = {0: 'Close', 1: 'Name'};",
		"export const c = (m: number) => t(MODES[m] ?? 'Unknown mode');",
		'export const d = (m: number) => t(MODES[m] ?? `Unknown (${m})`);',
		"export const e = (bad: boolean, k: number) => t(bad ? 'Closed' : MODES[k]);",
	].join('\n');
	const result = await gate([[CELL, source]]);
	assert.deepEqual(
		result.problems.map(p => [p.kind, p.line, p.shape, p.text]),
		[
			['new', 2, 'map', 'Zombie'],
			['new', 3, 'map', 'Zombie'],
			['new', 5, 'map', 'Unknown mode'],
			['new', 6, 'map', 'Unknown (${…})'],
			['new', 7, 'map', 'Closed'],
		],
	);
	assert.match(result.problems[3].message, /\{\{value\}\}/);
});

test('a lookup map declared inside a function is found by its scope; a parameter of the same name hides it', async () => {
	const FORM = 'src/components/input/ExampleForm.tsx';
	const local = "export function F(k: 'a' | 'b') {\n\tconst labels = {a: 'Port', b: 'Zone'};\n\treturn t(labels[k]);\n}\n";
	assert.deepEqual((await gate([[FORM, local]])).problems.map(p => [p.kind, p.line, p.text]), [['new', 3, 'Zone']]);
	const shadowed = "const NAMES = {a: 'Port'};\nexport function f(NAMES: Record<string, string>, k: string) {\n\treturn t(NAMES[k]);\n}\n";
	assert.deepEqual(kinds(await gate([[FORM, shadowed]])), ['unverifiable']);
});

test('a lookup map that is not a same-file const object of string literals cannot be verified and is never accepted by the baseline', async () => {
	const PANEL = 'src/components/panel/ExamplePanel.tsx';
	const sources = [
		'export function named(table: Record<string, string>, token: string) {\n\treturn t(table[token]);\n}\n',
		"import {NAMES} from './names';\nexport const a = (k: string) => t(NAMES[k]);\n",
		'const BUILT = Object.fromEntries(PAIRS);\nexport const a = (k: string) => t(BUILT[k]);\n',
		"let NAMES = {a: 'Port'};\nexport const a = (k: string) => t(NAMES[k]);\n",
		"const NAMES = {a: 'Port', b: label};\nexport const a = (k: string) => t(NAMES[k]);\n",
		"const NAMES = {a: 'Port', ...MORE};\nexport const a = (k: string) => t(NAMES[k]);\n",
		"const STATES = {a: {label: 'Port'}, b: {icon: X}};\nexport const a = (k: string) => t(STATES[k]?.label);\n",
		"const NAMES = {a: 'Port'};\nexport const a = (k: string, other: string) => t(NAMES[k] ?? other);\n",
	];
	for (const source of sources) {
		const result = await gate([[PANEL, source]], {baseline: {[PANEL]: {map: {table: 1}}}});
		assert.ok(kinds(result).includes('unverifiable'), source);
		const problem = result.problems.find(p => p.kind === 'unverifiable');
		assert.equal(problem.shape, 'map');
		assert.match(problem.message, /cannot verify: t\(\) reads a lookup map/);
	}
});

test('other argument forms of t() are not the lookup-map shape', async () => {
	const PAGE = 'src/pages/ExamplePage.tsx';
	const source = [
		'export const a = (res: {localeKey: string}) => t(res.localeKey);',
		'export const b = (failures: {localeKey: string}[]) => t(failures[0].localeKey);',
		'export const c = (option: string) => t(option);',
		'export const d = () => t(STATUS_LOCALE_KEYS.unknown);',
		"export const e = (up: boolean) => t(up ? 'Up' : 'Down');",
		'export const f = (k: string) => t(objectiveClass(k));',
	].join('\n');
	assert.deepEqual((await gate([[PAGE, source]])).problems, []);
});

test('a validation message beside field or isValid needs a key; a template issue is checked by its key', async () => {
	const VALIDATOR = 'src/types/example_validation.ts';
	const source = [
		"export const a = (issues: Issue[]) => issues.push({field: 'port', message: 'Port'});",
		"export const b = (issues: Issue[]) => issues.push({field: 'zone', message: 'Zone is invalid.'});",
		"export const c = () => ({isValid: false, message: 'Name is too short.'});",
		"export const d = (single: boolean) => ({field: 'endpoints', message: single ? 'Name' : 'Plain topology fails.'});",
		'export const e = (n: number) => ({field: \'n\', message: `Value ${n} is too big.`});',
		"export const f = (n: number) => ({field: 'n', message: `Value ${n} is too big.`, key: 'Value {{n}} is too big.', values: {n}});",
		"export const g = (n: number) => ({field: 'n', message: `Port ${n}`, key: 'Port', values: {n}});",
	].join('\n');
	const result = await gate([[VALIDATOR, source]]);
	assert.deepEqual(
		result.problems.map(p => [p.kind, p.line, p.shape, p.text]),
		[
			['new', 2, 'message', 'Zone is invalid.'],
			['new', 3, 'message', 'Name is too short.'],
			['new', 4, 'message', 'Plain topology fails.'],
			['new', 5, 'message', 'Value ${…} is too big.'],
			['new', 6, 'message', 'Value {{n}} is too big.'],
		],
	);
	assert.match(result.problems[0].message, /^src\/types\/example_validation\.ts:2 message "Zone is invalid\.": no key/);
	assert.match(result.problems[0].message, /through t\(\)/);
	assert.match(result.problems[0].message, /en, ko and ja/);
	assert.match(result.problems[3].message, /\{\{value\}\}/);
});

test('an issue key that is not a literal cannot be verified', async () => {
	const source = [
		"export const a = (key: string) => ({field: 'host', message: 'Host is bad.', key});",
		"export const b = (k: string) => ({field: 'host', message: 'Host is bad.', key: k, values: {}});",
	].join('\n');
	const result = await gate([['src/types/example_validation.ts', source]]);
	assert.deepEqual(result.problems.map(p => [p.kind, p.line, p.shape]), [['unverifiable', 1, 'message'], ['unverifiable', 2, 'message']]);
	assert.match(result.problems[0].message, /cannot verify: the form renders this issue's key through t\(\)/);
});

test('pin: a message held in a variable, given by t(), or in an object without field or isValid is not the message shape', async () => {
	const source = [
		"export const a = (host: string) => ({field: 'host', message: host});",
		"export const b = (message: string) => ({field: 'host', message});",
		"export const c = () => ({field: 'host', message: t('Port')});",
		"export const d = () => ({severity: 'error', message: 'Zone is invalid.'});",
	].join('\n');
	assert.deepEqual((await gate([['src/types/example_validation.ts', source]])).problems, []);
});

test('a description written in a param_desc attribute needs a key, in each branch of a conditional', async () => {
	const FORM = 'src/components/input/ExampleForm.tsx';
	const source = [
		"export const A = () => <ParamBox label={t('Port')} param_desc={{type: 'string', description: 'Port'}} />;",
		"export const B = () => <ParamBox label={t('Port')} param_desc={{type: 'string', description: 'Zone of the rule'}} />;",
		"export const C = (ca: boolean) => <ParamBox label={t('Port')} param_desc={{...params?.port, description: ca ? 'Name' : 'Leaf certificate'}} />;",
		"export const D = (m: string) => <ParamBox label={t('Port')} param_desc={{description: m === 'a' ? 'First help' : m === 'b' ? 'Second help' : 'Port'}} />;",
	].join('\n');
	const result = await gate([[FORM, source]]);
	assert.deepEqual(
		result.problems.map(p => [p.kind, p.line, p.shape, p.text]),
		[
			['new', 2, 'description', 'Zone of the rule'],
			['new', 3, 'description', 'Leaf certificate'],
			['new', 4, 'description', 'First help'],
			['new', 4, 'description', 'Second help'],
		],
	);
	assert.match(result.problems[0].message, /^src\/components\/input\/ExampleForm\.tsx:2 description "Zone of the rule": no key/);
	assert.match(result.problems[0].message, /ParamBox renders/);
	assert.match(result.problems[0].message, /en, ko and ja/);
});

test('pin: a description held in a variable, given by t(), or outside a param_desc attribute is not the description shape', async () => {
	const source = [
		"export const A = (name: string) => <ParamBox label={t('Port')} param_desc={{type: 'string', description: name}} />;",
		"export const B = (description: string) => <ParamBox label={t('Port')} param_desc={{type: 'integer', description}} />;",
		"export const C = () => <ParamBox label={t('Port')} param_desc={{type: 'string', description: t('Name')}} />;",
		"export const D = () => <ParamBox label={t('Port')} param_desc={params?.port} />;",
		"export const meta = {name: {type: 'string', description: 'Policy definition name.'}};",
	].join('\n');
	assert.deepEqual((await gate([['src/components/input/ExampleForm.tsx', source]])).problems, []);
});

test('only tracked TypeScript sources outside tests and the generated API are scanned', async () => {
	const {isScanned} = await load();
	assert.equal(isScanned('src/components/table/LBTable.tsx'), true);
	assert.equal(isScanned('src/observability/parser.bench.ts'), true);
	assert.equal(isScanned('src/components/table/LBTable.test.tsx'), false);
	assert.equal(isScanned('src/common.test.ts'), false);
	assert.equal(isScanned('src/api/gen/gateway.ts'), false);
	assert.equal(isScanned('src/locales/en.json'), false);
	assert.equal(isScanned('e2e/tests/lb.spec.ts'), false);
});

test('a recorded literal passes wherever its line moves, and one copy more than recorded fails', async () => {
	const baseline = {[TABLE]: {header: {Zone: 1}}};
	assert.deepEqual((await gate([[TABLE, columns("\n\n\t{data_key: 'zone', header: 'Zone'},")]], {baseline})).problems, []);
	const result = await gate([[TABLE, columns("\t{data_key: 'zone', header: 'Zone'},\n\t{data_key: 'zone2', header: 'Zone'},")]], {baseline});
	assert.deepEqual(kinds(result), ['new', 'new']);
	assert.match(result.problems[0].message, /found 2, recorded 1/);
});

test('a recorded literal that disappeared or got a key is stale and fails', async () => {
	const baseline = {[TABLE]: {header: {Zone: 2, Port: 1}}};
	const result = await gate([[TABLE, columns("\t{data_key: 'zone', header: 'Zone'},\n\t{data_key: 'port', header: 'Port'},")]], {baseline});
	assert.deepEqual(kinds(result), ['stale', 'stale']);
	const messages = result.problems.map(p => p.message).join('\n');
	assert.match(messages, /"Zone" \(recorded 2, found 1\)/);
	assert.match(messages, /"Port" \(recorded 1, found 0\)/);
	assert.match(messages, /--shrink-baseline/);
});

test('the allowlist accepts a whole string only, and needs a reason and a use', async () => {
	const allowlist = {CIDR: 'IP prefix notation; the same in every language'};
	assert.deepEqual((await gate([[TABLE, columns("\t{data_key: 'cidr', header: 'CIDR'},")]], {allowlist})).problems, []);
	assert.deepEqual(kinds(await gate([[TABLE, columns("\t{data_key: 'cidr', header: 'CIDR block'},")]], {allowlist})), ['new', 'allowlist']);
	assert.deepEqual(kinds(await gate([[TABLE, columns("\t{data_key: 'cidr', header: 'CIDR'},")]], {allowlist: {CIDR: ' '}})), ['allowlist']);
	const unused = await gate([[TABLE, columns("\t{data_key: 'port', header: 'Port'},")]], {allowlist});
	assert.deepEqual(kinds(unused), ['allowlist']);
	assert.match(unused.problems[0].message, /"CIDR"/);
});

test('shrinking removes stale entries and lowers counts, and never adds an entry', async () => {
	const {shrinkBaseline, evaluate} = await load();
	const baseline = {[TABLE]: {header: {Zone: 3, Gone: 1}, tooltip: {Old: 1}}, 'src/Removed.tsx': {header: {Zone: 1}}};
	const sources = [{file: TABLE, text: columns("\t{data_key: 'zone', header: 'Zone'},\n\t{data_key: 'new', header: 'Brand new'},")}];
	const {current} = evaluate({sources, catalogue, baseline, allowlist: {}});
	assert.deepEqual(shrinkBaseline(baseline, current), {[TABLE]: {header: {Zone: 1}}});
});

// The command line, on a throwaway git repository.
function repo(files) {
	const root = mkdtempSync(join(tmpdir(), 'locale-literals-'));
	for (const [file, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, file)), {recursive: true});
		writeFileSync(join(root, file), text);
	}
	execFileSync('git', ['init', '-q'], {cwd: root});
	execFileSync('git', ['add', '-A'], {cwd: root});
	return root;
}
const BASELINE = 'scripts/locale-literal-baseline.json';

test('first generation writes the baseline once and refuses when the file exists', async t => {
	const {run} = await load();
	const root = repo({'src/locales/en.json': JSON.stringify(catalogue), 'scripts/locale-literal-allowlist.json': '{}\n', [TABLE]: columns("\t{data_key: 'zone', header: 'Zone'},")});
	t.after(() => rmSync(root, {recursive: true, force: true}));
	assert.equal(run({root, args: []}).code, 1);
	assert.equal(run({root, args: ['--init-baseline']}).code, 0);
	assert.deepEqual(JSON.parse(readFileSync(join(root, BASELINE), 'utf8')), {[TABLE]: {header: {Zone: 1}}});
	assert.equal(run({root, args: []}).code, 0);
	writeFileSync(join(root, BASELINE), '{}\n');
	const refused = run({root, args: ['--init-baseline']});
	assert.equal(refused.code, 2);
	assert.match(refused.err.join('\n'), /exists/);
	assert.equal(readFileSync(join(root, BASELINE), 'utf8'), '{}\n');
});

test('the shrink mode writes only a smaller baseline, then checks', async t => {
	const {run} = await load();
	const root = repo({
		'src/locales/en.json': JSON.stringify(catalogue),
		[TABLE]: columns("\t{data_key: 'zone', header: 'Zone'},\n\t{data_key: 'new', header: 'Brand new'},"),
		[BASELINE]: JSON.stringify({[TABLE]: {header: {Zone: 2, Gone: 1}}}),
	});
	t.after(() => rmSync(root, {recursive: true, force: true}));
	const result = run({root, args: ['--shrink-baseline']});
	assert.deepEqual(JSON.parse(readFileSync(join(root, BASELINE), 'utf8')), {[TABLE]: {header: {Zone: 1}}});
	assert.equal(result.code, 1, 'the new literal still fails after shrinking');
	assert.match(result.err.join('\n'), /"Brand new"/);
	const missing = repo({'src/locales/en.json': JSON.stringify(catalogue)});
	t.after(() => rmSync(missing, {recursive: true, force: true}));
	assert.equal(run({root: missing, args: ['--shrink-baseline']}).code, 2);
	assert.equal(existsSync(join(missing, BASELINE)), false);
});
