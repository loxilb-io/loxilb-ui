//---------------------------------------------------------
// BGP policy dialog: what the statement editor shows and keeps
// (npx vitest run src/components/input/BGPPolicyInputForm.test.tsx)
//
// The field metadata is a stub in the shape the gateway's /meta gives
// (bgpPolicyMetaStub.ts). The request body itself is checked by the page
// test (pages/network/BGPDefinitionPage.test.tsx).
//---------------------------------------------------------
import BGPPolicyInputForm from 'components/input/BGPPolicyInputForm';
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import 'locales/i18n';
import {bgpPolicyFields} from './bgpPolicyMetaStub';

const state = vi.hoisted(() => ({fields: {} as any}));
vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw'})}));
vi.mock('hooks/query/queryHooks', () => ({useMetadata: () => ({is_fetched: true, param_fields: state.fields, get_param: () => state.fields})}));

beforeEach(() => {
	state.fields = bgpPolicyFields();
});
afterEach(() => cleanup());

const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)?.[0];
const inputs = (label: RegExp) => screen.getAllByLabelText(label) as HTMLInputElement[];
const type = (label: RegExp, value: string, i = 0) => fireEvent.change(inputs(label)[i], {target: {value}});
const toggleEditors = () => fireEvent.click(screen.getAllByRole('button', {name: /edit/i})[0]);
/** Expand the condition sections: a collapsed section hides its buttons. */
const expandConditions = () => screen.getAllByRole('button', {name: 'BGP Conditions'}).forEach(b => fireEvent.click(b));

/** A list field (TextBoxArray): its caption, its rows and its own Add button. */
function listField(caption: string, i: number) {
	const box = screen.getAllByText(caption)[i].parentElement as HTMLElement;
	return {
		rows: () => within(box).queryAllByRole('textbox') as HTMLInputElement[],
		add: (value: string) => {
			fireEvent.click(within(box).getByRole('button', {name: 'Add'}));
			const rows = within(box).getAllByRole('textbox');
			fireEvent.change(rows[rows.length - 1], {target: {value}});
		},
	};
}

/** Render the dialog's form with `n` named statements. */
function openForm(n = 1) {
	const onChange = vi.fn();
	render(<BGPPolicyInputForm onChange={onChange} />);
	for (let i = 0; i < n; i++) {
		fireEvent.click(screen.getByRole('button', {name: 'Add'}));
		type(/^Statement Name/, `stmt-${i}`, i);
	}
	return onChange;
}

// A large MUI form driven by label queries; a test can take about 5 s under full-suite load.
describe('BGP policy statement editor', { timeout: 30000 }, () => {
	it('shows every action the operator typed', () => {
		openForm();
		toggleEditors();
		type(/^MED/, '100');
		type(/^Next Hop$/, '192.0.2.1');
		type(/^Local Preference/, '200');
		type(/^AS Path Prepend/, '65001');
		type(/^Repeat N/, '2');
		type(/^Options/, 'add', 0);
		type(/^Options/, 'remove', 1);
		type(/^Options/, 'replace', 2);

		expect(inputs(/^MED/)[0].value).toBe('100');
		expect(inputs(/^Next Hop$/)[0].value).toBe('192.0.2.1');
		expect(inputs(/^Local Preference/)[0].value).toBe('200');
		expect(inputs(/^AS Path Prepend/)[0].value).toBe('65001');
		expect(inputs(/^Repeat N/)[0].value).toBe('2');
		expect(inputs(/^Options/).map(el => el.value)).toEqual(['add', 'remove', 'replace']);
	});

	it('keeps the list fields of every statement when the editors are closed and opened again', () => {
		const onChange = openForm(2);
		toggleEditors();
		expandConditions();
		for (const i of [0, 1]) {
			listField('AFI/SAFI In', i).add(`ipv4-unicast-${i}`);
			listField('Next Hop In List', i).add(`192.0.2.${i + 1}`);
		}

		toggleEditors();
		toggleEditors();
		expandConditions();

		for (const i of [0, 1]) {
			expect(listField('AFI/SAFI In', i).rows().map(el => el.value)).toEqual([`ipv4-unicast-${i}`]);
			expect(listField('Next Hop In List', i).rows().map(el => el.value)).toEqual([`192.0.2.${i + 1}`]);
		}
		const sent = last(onChange).statements;
		for (const i of [0, 1]) {
			expect(sent[i].conditions.bgpConditions.afiSafiIn).toEqual([`ipv4-unicast-${i}`]);
			expect(sent[i].conditions.bgpConditions.nextHopInList).toEqual([`192.0.2.${i + 1}`]);
		}
	});

	it('keeps every default the editors pick when they open in one render', () => {
		// The match options carry an enum here (the vendored schema states
		// any/all/invert only in a description), so each selector writes its
		// default from an effect when the editors open: eight writes in one
		// commit, across two statements.
		const fields = bgpPolicyFields();
		const opts = (x: any) => ({...x, enum: ['any', 'all', 'invert']});
		const c = fields.statements.items.conditions;
		c.matchNeighborSet.matchSetOption = opts(c.matchNeighborSet.matchSetOption);
		c.matchPrefixSet.matchSetOption = opts(c.matchPrefixSet.matchSetOption);
		c.bgpConditions.matchCommunitySet.matchSetOptions = opts(c.bgpConditions.matchCommunitySet.matchSetOptions);
		c.bgpConditions.matchAsPathSet.matchSetOptions = opts(c.bgpConditions.matchAsPathSet.matchSetOptions);
		state.fields = fields;
		const onChange = openForm(2);

		act(() => toggleEditors());

		for (const s of last(onChange).statements) {
			expect(s.conditions.matchNeighborSet.matchSetOption).toBe('any');
			expect(s.conditions.matchPrefixSet.matchSetOption).toBe('any');
			expect(s.conditions.bgpConditions.matchCommunitySet.matchSetOptions).toBe('any');
			expect(s.conditions.bgpConditions.matchAsPathSet.matchSetOptions).toBe('any');
		}
	});

	it('gives the neighbor-set and prefix-set inputs the description and required flag of their metadata', () => {
		const fields = bgpPolicyFields();
		const c = fields.statements.items.conditions;
		const desc = (name: string) => ({type: 'string', required: true, description: `${name} described by the metadata`});
		c.matchNeighborSet = {neighborSet: desc('neighborSet'), matchSetOption: desc('neighbor matchSetOption')};
		c.matchPrefixSet = {prefixSet: desc('prefixSet'), matchSetOption: desc('prefix matchSetOption')};
		state.fields = fields;
		openForm();
		toggleEditors();

		const field = (label: string, description: string) => {
			const input = screen.getByLabelText(label);
			expect(screen.getByTitle(description).contains(input)).toBe(true);
		};
		field('Match Neighbor Set *', 'neighborSet described by the metadata');
		field('Match Prefix Set *', 'prefixSet described by the metadata');
		const options = screen.getAllByLabelText('Option *');
		expect(options).toHaveLength(2);
		expect(screen.getByTitle('neighbor matchSetOption described by the metadata').contains(options[0])).toBe(true);
		expect(screen.getByTitle('prefix matchSetOption described by the metadata').contains(options[1])).toBe(true);
	});
});
