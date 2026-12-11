#!/usr/bin/env node
// Untranslated UI literal gate (npm run locale:literals).
//
// `npm run locale:check` compares the key sets of the catalogues; it never
// sees a string that does not go through one of them. This gate reads the
// source and fails on a user-facing string with no key in src/locales/en.json
// (keys in this codebase are the English source strings):
//   header   the `header` of a table column definition (an object literal
//            with `data_key`, i.e. IDataTableColumnDef)
//   tooltip  the `tooltip` of such a column definition
//   menu     a `name` in src/types/menu.ts (renderers call t() on it; the
//            name is also the lookup identity of the item, so it stays a
//            plain literal)
//   t        a t('…') call whose literal key is missing (it renders English)
//   jsx-text text written directly between JSX tags
//   resource the literal resource name given to showAddError, showCreateError,
//            showUpdateError or showDeleteError (useErrorPopup translates it
//            into its headline), also when the helper is picked by a
//            conditional: (a ? showUpdateError : showAddError)('…', …)
// A header or tooltip must be a string literal, a template made only of
// t('…') parts, or t('…') itself; a menu name must be a string literal. Any
// other value cannot be verified and fails.
//
// Today's debt is recorded in scripts/locale-literal-baseline.json
// ({file: {shape: {text: count}}}). A recorded string passes while it is
// found no more often than recorded; an entry found less often than recorded
// is stale and fails, so the record only shrinks. Modes:
//   --shrink-baseline  remove stale entries and lower counts, then check;
//                      never adds an entry
//   --init-baseline    write the first baseline; refuses when the file exists
// Terms that read the same in every language are listed, each with a reason,
// in scripts/locale-literal-allowlist.json ({term: reason}). A term matches a
// whole string only, and an entry no string uses fails.
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import ts from 'typescript';

const CATALOGUE = 'src/locales/en.json';
const BASELINE = 'scripts/locale-literal-baseline.json';
const ALLOWLIST = 'scripts/locale-literal-allowlist.json';
const MENU_FILE = 'src/types/menu.ts';

export const isScanned = file => file.startsWith('src/') && /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.startsWith('src/api/gen/');

const propName = p => (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : undefined);
const literalText = n => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined);
const isTCall = n => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 't';
const isTOfLiteral = n => isTCall(n) && literalText(n.arguments[0]) !== undefined;
const ERROR_HELPER = /^show(Add|Create|Update|Delete)Error$/;
function isErrorHelper(e) {
	while (ts.isParenthesizedExpression(e)) e = e.expression;
	if (ts.isIdentifier(e)) return ERROR_HELPER.test(e.text);
	return ts.isConditionalExpression(e) && isErrorHelper(e.whenTrue) && isErrorHelper(e.whenFalse);
}

// One candidate per checked value: {kind: 'text', text} for a string whose
// key is checked, {kind: 'unverifiable'} for a value that cannot be read, or
// nothing for a value already in translated form.
function classify(value, shape) {
	const text = literalText(value);
	if (text !== undefined) return {kind: 'text', text};
	if (shape === 'menu') return {kind: 'unverifiable'};
	if (isTOfLiteral(value)) return undefined;
	if (ts.isTemplateExpression(value)) {
		const parts = [value.head.text, ...value.templateSpans.map(s => s.literal.text)];
		if (parts.some(p => /\p{L}/u.test(p))) return {kind: 'text', template: true, text: value.head.text + value.templateSpans.map(s => '${…}' + s.literal.text).join('')};
		return value.templateSpans.every(s => isTOfLiteral(s.expression)) ? undefined : {kind: 'unverifiable'};
	}
	return {kind: 'unverifiable'};
}

export function scanSource(file, text) {
	const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
	const found = [];
	const add = (node, shape, candidate) => {
		if (candidate) found.push({file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, shape, ...candidate});
	};
	const visit = node => {
		if (ts.isObjectLiteralExpression(node)) {
			const isColumn = node.properties.some(p => propName(p) === 'data_key');
			if (isColumn && !node.properties.some(p => propName(p) === 'header')) add(node, 'header', {kind: 'unverifiable'});
			for (const p of node.properties) {
				const name = propName(p);
				const shape = isColumn && (name === 'header' || name === 'tooltip') ? name : file === MENU_FILE && name === 'name' ? 'menu' : undefined;
				if (!shape) continue;
				add(p, shape, ts.isPropertyAssignment(p) ? classify(p.initializer, shape) : {kind: 'unverifiable'});
			}
		}
		if (isTOfLiteral(node)) add(node, 't', {kind: 'text', text: literalText(node.arguments[0])});
		if (ts.isCallExpression(node) && isErrorHelper(node.expression) && literalText(node.arguments[0]) !== undefined)
			add(node, 'resource', {kind: 'text', text: literalText(node.arguments[0])});
		if (ts.isJsxText(node) && /\p{L}/u.test(node.text)) add(node, 'jsx-text', {kind: 'text', text: node.text.trim().replace(/\s+/g, ' ')});
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return found;
}

const ADVICE = {
	header: 'Add the key to en, ko and ja, or, for a term that reads the same in every language, add it to scripts/locale-literal-allowlist.json with a reason.',
	tooltip: 'Add the key to en, ko and ja, or, for a term that reads the same in every language, add it to scripts/locale-literal-allowlist.json with a reason.',
	menu: 'Add the name as a key to en, ko and ja; keep it a plain string literal, it is also the lookup identity of the menu item.',
	t: 'Add the key to en, ko and ja.',
	'jsx-text': 'Render it with t() and add the key to en, ko and ja.',
	resource: 'The error headline translates this name: add it as a key to en, ko and ja.',
};
const TEMPLATE_ADVICE = "Fixed words in a template cannot be translated: write t('… {{value}} …', {value}) and add that key to en, ko and ja.";
const UNVERIFIABLE = {
	header: "cannot verify: use a literal key or t('...').",
	tooltip: "cannot verify: use a literal key or t('...').",
	menu: 'cannot verify: a menu name must be a plain string literal with a key in en.json.',
};

const count = (tree, file, shape, text) => tree[file]?.[shape]?.[text] ?? 0;
function bump(tree, {file, shape, text}) {
	const byShape = (tree[file] ??= {});
	const byText = (byShape[shape] ??= {});
	byText[text] = (byText[text] ?? 0) + 1;
}
const entries = tree => Object.entries(tree).flatMap(([file, shapes]) => Object.entries(shapes).flatMap(([shape, texts]) => Object.entries(texts).map(([text, n]) => ({file, shape, text, n}))));

// sources: [{file, text}]. Returns the problems and `current`, today's
// untranslated strings in baseline form.
export function evaluate({sources, catalogue, baseline, allowlist}) {
	const occurrences = sources.flatMap(s => scanSource(s.file, s.text));
	const used = new Set();
	const open = [];
	const unverifiable = [];
	for (const o of occurrences) {
		if (o.kind === 'unverifiable') unverifiable.push(o);
		else if (Object.hasOwn(catalogue, o.text)) continue;
		else if (Object.hasOwn(allowlist, o.text)) used.add(o.text);
		else open.push(o);
	}
	const current = {};
	for (const o of open) bump(current, o);

	const problems = [];
	for (const o of [...open, ...unverifiable]) {
		const where = `${o.file}:${o.line} ${o.shape}`;
		if (o.kind === 'unverifiable') {
			problems.push({...o, kind: 'unverifiable', message: `${where}: ${UNVERIFIABLE[o.shape]}`});
			continue;
		}
		const found = count(current, o.file, o.shape, o.text);
		const recorded = count(baseline, o.file, o.shape, o.text);
		if (found <= recorded) continue;
		const tally = recorded ? ` (found ${found}, recorded ${recorded} in ${BASELINE})` : '';
		problems.push({...o, kind: 'new', message: `${where} ${JSON.stringify(o.text)}: no key in ${CATALOGUE}${tally}. ${o.template ? TEMPLATE_ADVICE : ADVICE[o.shape]}`});
	}
	problems.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
	for (const e of entries(baseline)) {
		const found = count(current, e.file, e.shape, e.text);
		if (found < e.n)
			problems.push({...e, kind: 'stale', message: `${BASELINE}: STALE ${e.file} ${e.shape} ${JSON.stringify(e.text)} (recorded ${e.n}, found ${found}). Run npm run locale:literals -- --shrink-baseline.`});
	}
	for (const [term, reason] of Object.entries(allowlist)) {
		if (typeof reason !== 'string' || !reason.trim()) problems.push({kind: 'allowlist', text: term, message: `${ALLOWLIST}: ${JSON.stringify(term)} needs a reason.`});
		else if (!used.has(term)) problems.push({kind: 'allowlist', text: term, message: `${ALLOWLIST}: ${JSON.stringify(term)} is used by no string without a key; remove it.`});
	}
	return {problems, current, counts: {sources: sources.length, recorded: entries(baseline).reduce((s, e) => s + e.n, 0), allowed: Object.keys(allowlist).length}};
}

// Keeps each entry at most at today's count; drops what is gone. Adds nothing.
export function shrinkBaseline(baseline, current) {
	const out = {};
	for (const e of entries(baseline)) {
		const n = Math.min(e.n, count(current, e.file, e.shape, e.text));
		if (n > 0) ((out[e.file] ??= {})[e.shape] ??= {})[e.text] = n;
	}
	return out;
}

// Same order everywhere, so a shrink rewrites only the lines it removes.
const sorted = tree =>
	Object.fromEntries(
		Object.keys(tree)
			.sort()
			.map(file => [file, Object.fromEntries(Object.keys(tree[file]).sort().map(shape => [shape, Object.fromEntries(Object.keys(tree[file][shape]).sort().map(text => [text, tree[file][shape][text]]))]))]),
	);
const writeJson = (path, tree) => writeFileSync(path, JSON.stringify(sorted(tree), null, '\t') + '\n');
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

export function run({root, args}) {
	const out = [];
	const err = [];
	const mode = args.includes('--init-baseline') ? 'init' : args.includes('--shrink-baseline') ? 'shrink' : 'check';
	const baselinePath = join(root, BASELINE);
	const allowlistPath = join(root, ALLOWLIST);
	if (mode === 'init' && existsSync(baselinePath)) {
		err.push(`locale:literals: ${BASELINE} exists; the first generation runs once. Use --shrink-baseline to remove what is gone.`);
		return {code: 2, out, err};
	}
	if (mode === 'shrink' && !existsSync(baselinePath)) {
		err.push(`locale:literals: ${BASELINE} does not exist; nothing to shrink.`);
		return {code: 2, out, err};
	}
	const files = execFileSync('git', ['ls-files', '-z', '--', 'src'], {cwd: root, encoding: 'utf8'}).split('\0').filter(isScanned);
	const sources = files.map(file => ({file, text: readFileSync(join(root, file), 'utf8')}));
	const catalogue = readJson(join(root, CATALOGUE));
	const allowlist = existsSync(allowlistPath) ? readJson(allowlistPath) : {};
	let baseline = mode === 'init' || !existsSync(baselinePath) ? {} : readJson(baselinePath);

	if (mode === 'init') {
		const {problems, current} = evaluate({sources, catalogue, baseline, allowlist});
		const blocking = problems.filter(p => p.kind === 'unverifiable' || p.kind === 'allowlist');
		if (blocking.length) {
			err.push('locale:literals: the baseline records only strings without a key; fix these first:', ...blocking.map(p => '  ' + p.message));
			return {code: 1, out, err};
		}
		writeJson(baselinePath, current);
		baseline = current;
		out.push(`locale:literals: wrote ${BASELINE}.`);
	} else if (mode === 'shrink') {
		const {current} = evaluate({sources, catalogue, baseline, allowlist});
		const smaller = shrinkBaseline(baseline, current);
		const removed = entries(baseline).reduce((s, e) => s + e.n, 0) - entries(smaller).reduce((s, e) => s + e.n, 0);
		writeJson(baselinePath, smaller);
		baseline = smaller;
		out.push(`locale:literals: removed ${removed} recorded occurrence(s) from ${BASELINE}.`);
	}

	const {problems, counts} = evaluate({sources, catalogue, baseline, allowlist});
	const summary = `(${counts.sources} files, ${counts.recorded} recorded, ${counts.allowed} allowed terms)`;
	if (problems.length) {
		err.push(`locale:literals FAILED — ${problems.length} finding(s)  ${summary}`, '', ...problems.map(p => '  ' + p.message));
		return {code: 1, out, err};
	}
	out.push(`locale:literals OK  ${summary}`);
	return {code: 0, out, err};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const {code, out, err} = run({root: join(dirname(fileURLToPath(import.meta.url)), '..'), args: process.argv.slice(2)});
	for (const line of out) console.log(line);
	for (const line of err) console.error(line);
	process.exit(code);
}
