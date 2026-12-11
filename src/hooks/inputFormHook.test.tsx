//---------------------------------------------------------
// useFormWithParams: every write composes over the latest write
// (npx vitest run src/hooks/inputFormHook.test.tsx)
//
// Children's passive effects run before their parent's in one commit, and
// the hook lives in the parent. A copy of the form that the hook re-syncs
// from an effect is therefore older than a child's write in the same commit,
// and the next write built on it drops that child's field. A plain
// setForm(value) queued after the hook's functional defaults merge replaces
// the merge. These cases pin both, with the real ParamBox where it matters.
//---------------------------------------------------------
import {act, cleanup, render} from '@testing-library/react';
import ParamBox from 'components/element/ParamBox';
import useFormWithParams from 'hooks/inputFormHook';
import {useEffect, useRef} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import 'locales/i18n';

// Stable identities, as React Query hands them back: a fresh get_param per
// render would re-run the hook's params memo and its defaults merge each time.
const INST = {id: 1, name: 'gw'};
const NOT_FETCHED = {is_fetched: false, param_fields: undefined, get_param: () => undefined};
let metadata: any = NOT_FETCHED;
let fetched = true;
function setParams(params: any) {
	metadata = {is_fetched: true, param_fields: params, get_param: () => params};
}
vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => INST}));
vi.mock('hooks/query/queryHooks', () => ({useMetadata: () => (fetched ? metadata : NOT_FETCHED)}));

// Any interface of INPUT_PARAM_LIST without a path: the fields come from the stub.
const TYPE = 'IMirrorAttribute';

// A form that settles takes a handful of renders. Past this bound the writers
// are unmounted, so a write loop ends and fails on the count instead of hanging.
const RENDER_BOUND = 60;
const SETTLED_RENDERS = 15;
let renders = 0;

const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)?.[0];
const enumOf = (send_value: string) => ({type: 'string', enum: [{id: 0, name: send_value, send_value}]}) as any;

beforeEach(() => {
	fetched = true;
	renders = 0;
	setParams({a: {type: 'string'}, b: {type: 'string'}});
});
afterEach(() => cleanup());

describe('useFormWithParams effect order', () => {
	it('runs a child passive effect before its parent passive effect in one commit', () => {
		const order: string[] = [];
		function Child() {
			useEffect(() => void order.push('child'));
			return null;
		}
		function Parent() {
			useEffect(() => void order.push('parent'));
			return <Child />;
		}
		render(<Parent />);
		expect(order).toEqual(['child', 'parent']);
	});
});

describe('useFormWithParams writes from effects in successive commits', () => {
	it('keeps a field written in one commit when another field is written in the next', () => {
		// The first writer fires once (like a one-shot initial value); the second
		// writes only after it sees the first field, so it runs one commit later.
		function WriteOnce({value, onChange}: {value: unknown; onChange: (v: unknown) => void}) {
			const done = useRef(false);
			useEffect(() => {
				if (!done.current && !value) {
					done.current = true;
					onChange('A');
				}
			});
			return null;
		}
		function WriteAfter({after, value, onChange}: {after: unknown; value: unknown; onChange: (v: unknown) => void}) {
			useEffect(() => {
				if (after && !value) onChange('B');
			}, [after, value, onChange]);
			return null;
		}
		function Host({onChange}: {onChange: (d: any) => void}) {
			renders++;
			const {form, handleChange} = useFormWithParams<any>(TYPE, onChange);
			if (!form || renders > RENDER_BOUND) return null;
			return (
				<>
					<WriteOnce value={form.a} onChange={handleChange('a')} />
					<WriteAfter after={form.a} value={form.b} onChange={handleChange('b')} />
				</>
			);
		}
		const onChange = vi.fn();
		render(<Host onChange={onChange} />);
		expect(last(onChange)).toMatchObject({a: 'A', b: 'B'});
		expect(onChange).toHaveBeenCalledTimes(2);
	});

	it('settles when an enum field appears once another enum field has its default', () => {
		function Host({onChange}: {onChange: (d: any) => void}) {
			renders++;
			const {form, handleChange} = useFormWithParams<any>(TYPE, onChange);
			if (!form || renders > RENDER_BOUND) return null;
			return (
				<>
					<ParamBox label="A" value={form.a ?? ''} param_desc={enumOf('x')} onChange={handleChange('a')} />
					{form.a && <ParamBox label="B" value={form.b ?? ''} param_desc={enumOf('y')} onChange={handleChange('b')} />}
				</>
			);
		}
		const onChange = vi.fn();
		render(<Host onChange={onChange} />);
		expect(renders).toBeLessThan(SETTLED_RENDERS);
		expect(last(onChange)).toMatchObject({a: 'x', b: 'y'});
	});
});

describe('useFormWithParams schema defaults when the metadata arrives after mount', () => {
	const DEFAULTED = {mode: {type: 'integer', required: true, enum: [0, 1]}, p: {type: 'string'}};

	it('keeps a required enum default when the parent writes from an effect in the same commit', () => {
		setParams(DEFAULTED);
		fetched = false;
		function Host({onChange}: {onChange: (d: any) => void}) {
			const {form, handleChange} = useFormWithParams<any>(TYPE);
			// Declared after the hook, so it runs after the hook's own effects.
			useEffect(() => {
				if (form && form.p === undefined) handleChange('p')('P');
			}, [form, handleChange]);
			useEffect(() => {
				if (form) onChange(form);
			}, [form, onChange]);
			return null;
		}
		const onChange = vi.fn();
		const {rerender} = render(<Host onChange={onChange} />);
		fetched = true;
		act(() => rerender(<Host onChange={onChange} />));
		expect(last(onChange)).toMatchObject({mode: 0, p: 'P'});
	});

	it('pin: keeps a required enum default when a child writes from an effect in the same commit', () => {
		setParams(DEFAULTED);
		fetched = false;
		function Child({value, onChange}: {value: unknown; onChange: (v: unknown) => void}) {
			useEffect(() => {
				if (value === undefined) onChange('P');
			}, [value, onChange]);
			return null;
		}
		function Host({onChange}: {onChange: (d: any) => void}) {
			const {form, handleChange} = useFormWithParams<any>(TYPE);
			useEffect(() => {
				if (form) onChange(form);
			}, [form, onChange]);
			return form ? <Child value={form.p} onChange={handleChange('p')} /> : null;
		}
		const onChange = vi.fn();
		const {rerender} = render(<Host onChange={onChange} />);
		fetched = true;
		act(() => rerender(<Host onChange={onChange} />));
		expect(last(onChange)).toMatchObject({mode: 0, p: 'P'});
	});
});

describe('useFormWithParams writes from effects in one commit', () => {
	it('pin: keeps the defaults of two enum fields mounted together', () => {
		function Host({onChange}: {onChange: (d: any) => void}) {
			const {form, handleChange} = useFormWithParams<any>(TYPE, onChange);
			if (!form) return null;
			return (
				<>
					<ParamBox label="A" value={form.a ?? ''} param_desc={enumOf('x')} onChange={handleChange('a')} />
					<ParamBox label="B" value={form.b ?? ''} param_desc={enumOf('y')} onChange={handleChange('b')} />
				</>
			);
		}
		const onChange = vi.fn();
		render(<Host onChange={onChange} />);
		expect(last(onChange)).toMatchObject({a: 'x', b: 'y'});
	});
});
