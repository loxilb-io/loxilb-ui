//---------------------------------------------------------
// BGP defined set: the prefix list when the metadata arrives late
// (npx vitest run src/components/input/BGPDefineSetInputForm.test.tsx)
//
// The form sets its type to "prefix" from an effect as soon as the form
// exists. When the field metadata answered after the dialog opened, that
// write replaced the schema defaults, so the form had no prefix list: no row
// was shown and Add did nothing. The stub follows the vendored request
// schema of a defined set (name required, List, prefixList of
// ipPrefix/masklengthRange), shaped as the gateway's /meta gives it: the
// items of an array are a map of their fields, with no `properties` level,
// so the dialog opens with no prefix row and Add makes the first one.
//---------------------------------------------------------
import BGPDefinedSetInputForm from 'components/input/BGPDefineSetInputForm';
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import 'locales/i18n';

const DEFINED_SET_PARAMS = {
	name: {type: 'string', required: true, description: 'Defined-set name'},
	List: {type: 'array', required: false, items: {type: 'string', required: false}},
	prefixList: {
		type: 'array',
		required: false,
		items: {ipPrefix: {type: 'string', required: false}, masklengthRange: {type: 'string', required: false}},
	},
};
const METADATA = {is_fetched: true, param_fields: DEFINED_SET_PARAMS, get_param: () => DEFINED_SET_PARAMS};
const NOT_FETCHED = {is_fetched: false, param_fields: undefined, get_param: () => undefined};
let metadata: typeof METADATA | typeof NOT_FETCHED = METADATA;

const INST = {id: 1, name: 'gw'};
vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => INST}));
vi.mock('hooks/query/queryHooks', () => ({useMetadata: () => metadata}));

beforeEach(() => {
	metadata = METADATA;
});
afterEach(() => cleanup());

const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)?.[0];
const prefixInputs = () => screen.queryAllByLabelText(/^IP Prefix/);

function openPrefixList() {
	fireEvent.click(screen.getByRole('button', {name: /Prefix List/}));
}

// The List field has an Add button of its own: use the one of the prefix list.
const addRow = () => fireEvent.click(within(screen.getByRole('region', {name: /Prefix List/})).getByRole('button', {name: 'Add'}));

function addPrefix(onChange: ReturnType<typeof vi.fn>) {
	openPrefixList();
	expect(prefixInputs()).toHaveLength(0);
	addRow();
	expect(prefixInputs()).toHaveLength(1);
	fireEvent.change(prefixInputs()[0], {target: {value: '10.0.0.0/8'}});
	addRow();
	expect(prefixInputs()).toHaveLength(2);
	expect(last(onChange)).toMatchObject({definedType: 'prefix', name: ''});
	expect(last(onChange).prefixList).toHaveLength(2);
	expect(last(onChange).prefixList[0].ipPrefix).toBe('10.0.0.0/8');
}

describe('BGPDefinedSetInputForm prefix list', () => {
	it('adds prefix rows when the metadata arrives after the form opened', () => {
		metadata = NOT_FETCHED;
		const onChange = vi.fn();
		const {rerender} = render(<BGPDefinedSetInputForm onChange={onChange} />);
		metadata = METADATA;
		act(() => rerender(<BGPDefinedSetInputForm onChange={onChange} />));

		addPrefix(onChange);
	});

	it('pin: adds prefix rows when the metadata is there at first render', () => {
		const onChange = vi.fn();
		render(<BGPDefinedSetInputForm onChange={onChange} />);

		addPrefix(onChange);
	});
});

describe('BGPDefinedSetInputForm prefix rows', () => {
	it('an edit of a row leaves the form it replaces as it was', () => {
		const onChange = vi.fn();
		render(<BGPDefinedSetInputForm onChange={onChange} />);
		addPrefix(onChange);
		const earlier = last(onChange);
		const kept = JSON.stringify(earlier);

		fireEvent.change(screen.getAllByLabelText(/^Mask Length Range/)[0], {target: {value: '8..24'}});

		expect(last(onChange).prefixList[0]).toEqual({ipPrefix: '10.0.0.0/8', masklengthRange: '8..24'});
		expect(JSON.stringify(earlier)).toBe(kept);
	});
});
