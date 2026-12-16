//---------------------------------------------------------
// A log range bound is cleared only when its field is cleared
//---------------------------------------------------------
// Deleting one part of a set date makes the picker report "no date", the same
// report a cleared field gives. Taking every such report as "remove the bound"
// silently widened the log query while the field still showed most of a date.
// The bound goes only when every section is empty (the clear button, or every
// part deleted); otherwise the last valid range stays.
import 'locales/i18n';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import DateTimeRangeSelector from './DateTimeRangeSelector';

// A desktop browser with a fine pointer, so the pickers render the fields an
// operator types into.
const originalMatchMedia = window.matchMedia;
beforeAll(() => {
	Object.defineProperty(window, 'matchMedia', {
		configurable: true,
		writable: true,
		value: (query: string) => ({
			matches: query.includes('pointer: fine'),
			media: query,
			onchange: null,
			addListener: () => {},
			removeListener: () => {},
			addEventListener: () => {},
			removeEventListener: () => {},
			dispatchEvent: () => false,
		}),
	});
});
afterAll(() => {
	Object.defineProperty(window, 'matchMedia', {configurable: true, writable: true, value: originalMatchMedia});
});
afterEach(cleanup);

const START = '2030-12-31T14:30:00.000Z';
const SECTIONS = ['Month', 'Day', 'Year', 'Hours', 'Minutes', 'Meridiem'];

/** The start picker's section: the start field comes first. */
const startSection = (name: string) => screen.getAllByRole('spinbutton', {name})[0];

/** The end picker's section: the end field comes second. */
const endSection = (name: string) => screen.getAllByRole('spinbutton', {name})[1];

/** Backspace on one section, as a browser delivers it: the section's text becomes empty. */
function backspace(name: string, section = startSection) {
	const element = section(name);
	act(() => element.focus());
	fireEvent.keyDown(element, {key: 'Backspace'});
	fireEvent.input(element, {target: {textContent: ''}});
	fireEvent.keyUp(element, {key: 'Backspace'});
}

function renderSelector(end = '') {
	const setStart = vi.fn();
	const setEnd = vi.fn();
	render(
		<DateTimeRangeSelector
			startLabel="From"
			endLabel="To"
			start_datetime={START}
			end_datetime={end}
			set_start_datetime_str={setStart}
			set_end_datetime_str={setEnd}
		/>,
	);
	return {setStart, setEnd};
}

describe('the start bound of the log range', () => {
	it('stays when one part of the date is deleted', () => {
		const {setStart} = renderSelector();
		backspace('Year');
		act(() => startSection('Year').blur());
		expect(setStart).not.toHaveBeenCalled();
	});

	it('goes when the field is cleared with the clear button', () => {
		const {setStart} = renderSelector();
		fireEvent.click(screen.getAllByRole('button', {name: 'Clear'})[0]);
		expect(setStart).toHaveBeenLastCalledWith('');
	});

	it('goes when every part of the date is deleted', () => {
		const {setStart} = renderSelector();
		for (const name of SECTIONS) backspace(name);
		expect(setStart).toHaveBeenLastCalledWith('');
	});
});

describe('the end bound of the log range', () => {
	it('stays when one part of the date is deleted', () => {
		const {setEnd} = renderSelector('2031-01-31T14:30:00.000Z');
		backspace('Year', endSection);
		act(() => endSection('Year').blur());
		expect(setEnd).not.toHaveBeenCalled();
	});
});
