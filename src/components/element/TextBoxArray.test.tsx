//---------------------------------------------------------
// TextBoxArray: a list field keeps the list it is given
// (npx vitest run src/components/element/TextBoxArray.test.tsx)
//
// A list field that was mounted with entries (a dialog section opened again,
// a form that already holds a list) wrote an empty list from a mount effect,
// so the entries were lost from the form while the operator had not touched
// the field. Rendered in StrictMode, which runs mount effects twice.
//---------------------------------------------------------
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {StrictMode} from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import 'locales/i18n';
import TextBoxArray from './TextBoxArray';

afterEach(() => cleanup());

const rows = () => (screen.queryAllByRole('textbox') as HTMLInputElement[]).map(el => el.value);

describe('TextBoxArray', () => {
	it('mounted with entries, keeps them and writes nothing', () => {
		const onChange = vi.fn();
		render(
			<StrictMode>
				<TextBoxArray label="Next Hop In List" value={['192.0.2.1', '192.0.2.2']} type="string" onChange={onChange} />
			</StrictMode>,
		);

		expect(rows()).toEqual(['192.0.2.1', '192.0.2.2']);
		expect(onChange).not.toHaveBeenCalled();
	});

	it('mounted again with entries, keeps them and writes nothing', () => {
		const onChange = vi.fn();
		const field = <TextBoxArray label="AFI/SAFI In" value={['ipv4-unicast']} type="string" onChange={onChange} />;
		const {unmount} = render(<StrictMode>{field}</StrictMode>);
		unmount();
		render(<StrictMode>{field}</StrictMode>);

		expect(rows()).toEqual(['ipv4-unicast']);
		expect(onChange).not.toHaveBeenCalled();
	});

	it('pin: an edit, an add and a delete write the list they make', () => {
		const onChange = vi.fn();
		render(
			<StrictMode>
				<TextBoxArray label="List" value={['a', 'b']} type="string" onChange={onChange} />
			</StrictMode>,
		);
		onChange.mockClear();

		fireEvent.change(screen.getAllByRole('textbox')[1], {target: {value: 'c'}});
		fireEvent.click(screen.getByRole('button', {name: 'Add'}));
		fireEvent.click(screen.getAllByRole('button', {name: /delete/i})[0]);

		expect(onChange.mock.calls.map(c => c[0])).toEqual([['a', 'c'], ['a', 'b', ''], ['b']]);
	});
});
