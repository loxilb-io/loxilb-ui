//---------------------------------------------------------
// Mirror destination port vs. the late port list
// (npm test src/components/input/MirrorInputForm.test.tsx)
//
// The Port field is free text until /config/port/all answers, then a select
// whose first entry is auto-chosen for an EMPTY port. A port the operator
// already typed must survive the list's arrival: the create must carry the
// typed port, not the list's first entry.
//---------------------------------------------------------
import MirrorInputForm from 'components/input/MirrorInputForm';
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import 'locales/i18n';

// The /config/mirror fields exactly as the gateway's /meta shapes them
// (nested objects carry their fields directly, no type/properties wrapper).
const MIRROR_PARAMS = {
	mirrorIdent: {type: 'string', required: true, description: 'Mirror name'},
	mirrorInfo: {
		port: {type: 'string', required: false, description: 'Port where mirrored traffic needs to be sent'},
		remoteIP: {type: 'string', required: false, description: 'ERSPAN remote IP'},
		sourceIP: {type: 'string', required: false, description: 'ERSPAN source IP'},
		tunnelID: {type: 'integer', required: false, description: 'ERSPAN tunnel identifier'},
		type: {type: 'integer', required: false, enum: [0, 1, 2], description: 'Mirror type'},
		vlan: {type: 'integer', required: false, description: 'Mirror VLAN'},
	},
	targetObject: {
		attachment: {type: 'integer', required: true, enum: [0, 1], description: 'Attachment selector'},
		mirrObjName: {type: 'string', required: true, description: 'Target Names'},
	},
};

// The same fields from a gateway that takes a SPAN on a port only: the port is
// required, and each enum has one value.
const SPAN_ONLY_PARAMS = {
	...MIRROR_PARAMS,
	mirrorInfo: {
		...MIRROR_PARAMS.mirrorInfo,
		port: {...MIRROR_PARAMS.mirrorInfo.port, required: true},
		type: {...MIRROR_PARAMS.mirrorInfo.type, enum: [0]},
	},
	targetObject: {
		...MIRROR_PARAMS.targetObject,
		attachment: {...MIRROR_PARAMS.targetObject.attachment, enum: [1]},
	},
};

// Stable identities, as React Query hands back: a fresh array per render
// would re-fire every list-keyed effect and never settle.
const NO_RULES: never[] = [];
const PORT_LIST = [
	{portName: 'vlan3807', portNo: 1},
	{portName: 'vlan3843', portNo: 2},
];
let ports: typeof PORT_LIST | undefined;
const METADATA = {is_fetched: true, param_fields: MIRROR_PARAMS, get_param: () => MIRROR_PARAMS};
// The metadata answer as the form sees it; NOT_FETCHED is the state before
// the /meta query answers.
const NOT_FETCHED = {is_fetched: false, param_fields: undefined, get_param: () => undefined};
let metadata: typeof METADATA | typeof NOT_FETCHED = METADATA;

const INST = {id: 1, name: 'gw'};
vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => INST}));
vi.mock('hooks/query/queryHooks', () => ({
	useMetadata: () => metadata,
	usePortAttr: () => ({data: ports}),
	useLoadBalancerConfig: () => ({data: NO_RULES}),
}));

beforeEach(() => {
	ports = undefined;
	metadata = METADATA;
});
afterEach(() => cleanup());

const lastCall = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls[fn.mock.calls.length - 1][0];

describe('MirrorInputForm destination port', () => {
	it('keeps a port typed before the port list arrives', () => {
		const onChange = vi.fn();
		const {rerender} = render(<MirrorInputForm onChange={onChange} />);

		fireEvent.change(screen.getByLabelText(/^Port( \*)?$/), {target: {value: 'vlan3843'}});
		expect(lastCall(onChange).mirrorInfo.port).toBe('vlan3843');

		ports = PORT_LIST;
		act(() => rerender(<MirrorInputForm onChange={onChange} />));

		expect(lastCall(onChange).mirrorInfo.port).toBe('vlan3843');
	});

	it('still defaults an untouched port to the first listed one', () => {
		const onChange = vi.fn();
		const {rerender} = render(<MirrorInputForm onChange={onChange} />);

		ports = PORT_LIST;
		act(() => rerender(<MirrorInputForm onChange={onChange} />));

		expect(lastCall(onChange).mirrorInfo.port).toBe('vlan3807');
	});
});

//---------------------------------------------------------
// Only what the gateway implements can be sent
//---------------------------------------------------------
// The gateway creates a SPAN attached to a port and refuses everything else:
// RSPAN, ERSPAN, attachment to a rule, a VLAN. Plain loxilb takes an RSPAN
// without a VLAN and copies as for a SPAN. RSPAN, ERSPAN and Rule stay listed,
// disabled, with the reason, and the VLAN field is locked.
//
// Four places used to default the attachment to Rule (0): the form hook's
// metadata seed, the subform's own effect, ParamBox and the select. Whatever
// is seeded, every announcement the page can act on (isValid true) carries
// attachment 1, and the form settles on Port with a port name.
const calls = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.map(call => call[0]);
const combo = (name: RegExp) => screen.getByRole('combobox', {name});
const RULE_REASON = 'Rule: not supported by the gateway. Attach the mirror to a port.';
const TYPE_REASON = 'RSPAN and ERSPAN: not supported. Use SPAN.';

function expectNothingValidButPort(onChange: ReturnType<typeof vi.fn>) {
	for (const data of calls(onChange).filter(data => data.isValid)) {
		expect(data.targetObject.attachment).toBe(1);
		expect(data.mirrorInfo.type).toBe(0);
		expect(data.mirrorInfo.vlan).toBeUndefined();
	}
}

describe('MirrorInputForm attachment', () => {
	it('settles on Port with the first port when the port list is there at first render', () => {
		ports = PORT_LIST;
		const onChange = vi.fn();
		render(<MirrorInputForm onChange={onChange} />);
		expect(lastCall(onChange).targetObject).toEqual({attachment: 1, mirrObjName: 'vlan3807'});
		expect(combo(/^Attachment Type/).textContent).toBe('Port');
		expectNothingValidButPort(onChange);
	});

	it('settles on Port with a port name when the port list arrives late', () => {
		const onChange = vi.fn();
		const {rerender} = render(<MirrorInputForm onChange={onChange} />);
		fireEvent.change(screen.getByLabelText(/^Mirror Identifier/), {target: {value: 'm1'}});
		expect(lastCall(onChange).targetObject.attachment).toBe(1);
		expect(lastCall(onChange).isValid).toBe(false);
		ports = PORT_LIST;
		act(() => rerender(<MirrorInputForm onChange={onChange} />));
		expect(lastCall(onChange).targetObject).toEqual({attachment: 1, mirrObjName: 'vlan3807'});
		expect(lastCall(onChange).isValid).toBe(true);
		expectNothingValidButPort(onChange);
	});

	it('stays invalid with an empty port list, without rendering in a loop', () => {
		ports = [];
		const onChange = vi.fn();
		render(<MirrorInputForm onChange={onChange} />);
		fireEvent.change(screen.getByLabelText(/^Mirror Identifier/), {target: {value: 'm1'}});
		expect(lastCall(onChange).targetObject.attachment).toBe(1);
		expect(lastCall(onChange).isValid).toBe(false);
		expect(onChange.mock.calls.length).toBeLessThan(20);
	});

	it('ends on Port when the metadata seed (attachment 0) arrives after mount, without rendering in a loop', () => {
		metadata = NOT_FETCHED;
		ports = PORT_LIST;
		const onChange = vi.fn();
		const {rerender} = render(<MirrorInputForm onChange={onChange} />);
		metadata = METADATA;
		act(() => rerender(<MirrorInputForm onChange={onChange} />));
		expect(lastCall(onChange).targetObject).toEqual({attachment: 1, mirrObjName: 'vlan3807'});
		expect(onChange.mock.calls.length).toBeLessThan(20);
		expectNothingValidButPort(onChange);
	});

	it('shows Rule disabled with its reason; it cannot be chosen by mouse or keyboard', async () => {
		ports = PORT_LIST;
		const onChange = vi.fn();
		const user = userEvent.setup();
		render(<MirrorInputForm onChange={onChange} />);
		const control = combo(/^Attachment Type/);
		expect(document.getElementById(control.getAttribute('aria-describedby') ?? '')?.textContent).toBe(RULE_REASON);

		fireEvent.mouseDown(control);
		const rule = screen.getByRole('option', {name: 'Rule'});
		expect(rule.getAttribute('aria-disabled')).toBe('true');
		fireEvent.click(rule);
		expect(lastCall(onChange).targetObject.attachment).toBe(1);

		await user.keyboard('{Escape}');
		await user.click(combo(/^Attachment Type/));
		await user.keyboard('{ArrowDown}{Enter}');
		expect(lastCall(onChange).targetObject).toEqual({attachment: 1, mirrObjName: 'vlan3807'});
		expect(calls(onChange).some(data => data.targetObject?.attachment === 0 && data.targetObject?.mirrObjName)).toBe(false);
	});
});

describe('MirrorInputForm type', () => {
	it('names RSPAN and ERSPAN as not supported', () => {
		ports = PORT_LIST;
		render(<MirrorInputForm onChange={vi.fn()} />);
		const control = combo(/^Type/);
		expect(control.textContent).toBe('SPAN');
		expect(document.getElementById(control.getAttribute('aria-describedby') ?? '')?.textContent).toBe(TYPE_REASON);
	});

	it('lists RSPAN disabled and does not let it be chosen', async () => {
		ports = PORT_LIST;
		const onChange = vi.fn();
		const user = userEvent.setup();
		render(<MirrorInputForm onChange={onChange} />);
		fireEvent.change(screen.getByLabelText(/^Mirror Identifier/), {target: {value: 'm1'}});

		fireEvent.mouseDown(combo(/^Type/));
		const listbox = within(screen.getByRole('listbox'));
		expect(listbox.getByRole('option', {name: 'SPAN'}).getAttribute('aria-disabled')).toBeNull();
		for (const name of ['RSPAN', 'ERSPAN']) {
			const option = listbox.getByRole('option', {name});
			expect(option.getAttribute('aria-disabled')).toBe('true');
			fireEvent.click(option);
			expect(lastCall(onChange).mirrorInfo.type).toBe(0);
		}

		// The menu ignores the click and stays open; its modal hides the control until it closes.
		await user.keyboard('{Escape}');
		await user.click(combo(/^Type/));
		await user.keyboard('{ArrowDown}{Enter}');
		expect(lastCall(onChange).mirrorInfo.type).toBe(0);
		expect(lastCall(onChange).isValid).toBe(true);
		expectNothingValidButPort(onChange);
	});
});

describe('MirrorInputForm VLAN', () => {
	it('is locked, and no VLAN is announced', () => {
		ports = PORT_LIST;
		const onChange = vi.fn();
		render(<MirrorInputForm onChange={onChange} />);
		fireEvent.change(screen.getByLabelText(/^Mirror Identifier/), {target: {value: 'm1'}});
		const vlan = screen.getByLabelText(/^VLAN/) as HTMLInputElement;
		expect(vlan.disabled).toBe(true);
		expect(vlan.value).toBe('');
		expect(vlan.getAttribute('aria-describedby')).toBeNull();
		expect(lastCall(onChange).mirrorInfo.vlan).toBeUndefined();
		expect(lastCall(onChange).isValid).toBe(true);
		expect(screen.queryByRole('alert')).toBeNull();
		expectNothingValidButPort(onChange);
	});
});

describe('MirrorInputForm body of a SPAN mirror on a port', () => {
	it('is the same as before the change for the same input', () => {
		ports = PORT_LIST;
		const onChange = vi.fn();
		render(<MirrorInputForm onChange={onChange} />);
		fireEvent.change(screen.getByLabelText(/^Mirror Identifier/), {target: {value: 'm1'}});
		// Picking Port by hand works on either side of the change.
		fireEvent.mouseDown(combo(/^Attachment Type/));
		fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', {name: 'Port'}));
		const {isValid, errors, ...body} = lastCall(onChange);
		expect(isValid).toBe(true);
		expect(JSON.parse(JSON.stringify(body))).toEqual({
			mirrorIdent: 'm1',
			mirrorInfo: {type: 0, port: 'vlan3807'},
			targetObject: {attachment: 1, mirrObjName: 'vlan3807'},
		});
	});

	it('is the same with the metadata of a gateway that takes a SPAN on a port only', () => {
		metadata = {is_fetched: true, param_fields: SPAN_ONLY_PARAMS, get_param: () => SPAN_ONLY_PARAMS};
		ports = PORT_LIST;
		const onChange = vi.fn();
		render(<MirrorInputForm onChange={onChange} />);
		fireEvent.change(screen.getByLabelText(/^Mirror Identifier/), {target: {value: 'm1'}});
		const {isValid, errors, ...body} = lastCall(onChange);
		expect(isValid).toBe(true);
		expect(JSON.parse(JSON.stringify(body))).toEqual({
			mirrorIdent: 'm1',
			mirrorInfo: {type: 0, port: 'vlan3807'},
			targetObject: {attachment: 1, mirrObjName: 'vlan3807'},
		});
	});
});
