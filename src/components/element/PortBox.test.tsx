//---------------------------------------------------------
// PortBox field errors. 0 is not a port, except where the field says that 0
// means "none" (an LB rule's Port Max: zero uses a single service port), and
// only that field opts in.
//---------------------------------------------------------
import 'locales/i18n';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import PortBox from './PortBox';

const invalid = 'Invalid port number.';
// ParamBox hands PortBox the text the form holds (BasicSettingsForm passes
// `portMax?.toString()`), so a stored 0 arrives as "0".
const text = (value: string) => value as unknown as number;

afterEach(cleanup);

describe('PortBox', () => {
	it.each([text('0'), 65536])('refuses %s by default', value => {
		render(<PortBox label="Port" value={value} onChange={vi.fn()} />);
		expect(screen.queryByText(invalid)).not.toBeNull();
	});

	it('refuses a typed 0 by default', () => {
		render(<PortBox label="Port" value={undefined} onChange={vi.fn()} />);
		fireEvent.change(screen.getByLabelText('Port'), {target: {value: '0'}});
		expect(screen.queryByText(invalid)).not.toBeNull();
	});

	it.each([1, 65535, undefined])('accepts %s by default', value => {
		render(<PortBox label="Port" value={value} onChange={vi.fn()} />);
		expect(screen.queryByText(invalid)).toBeNull();
	});

	it('accepts 0 where it opts in, set or typed', () => {
		render(<PortBox label="Port" value={text('0')} allowZero onChange={vi.fn()} />);
		expect(screen.queryByText(invalid)).toBeNull();
		fireEvent.change(screen.getByLabelText('Port'), {target: {value: '0'}});
		expect(screen.queryByText(invalid)).toBeNull();
	});

	it('still refuses 65536 where 0 is allowed', () => {
		render(<PortBox label="Port" value={65536} allowZero onChange={vi.fn()} />);
		expect(screen.queryByText(invalid)).not.toBeNull();
	});
});
