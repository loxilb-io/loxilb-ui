//---------------------------------------------------------
// A partly typed expiry never creates a key that does not expire
//---------------------------------------------------------
// The expiry picker does not report a partly typed date: from an empty field it
// reports nothing, and deleting one part of a full date reports "no date". An
// omitted expiry means the key never expires, so the form has to read the
// field's own sections and refuse a partial entry. These tests drive the real
// DateTimePicker with the keyboard, section by section.
import 'locales/i18n';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import ApiKeyInputForm from './ApiKeyInputForm';

// A desktop browser with a fine pointer, so the picker renders the field an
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

const section = (name: string) => screen.getByRole('spinbutton', {name});

/** One key on a section, as a browser delivers it: the section's text becomes the key ('' for Backspace). */
function press(name: string, key: string) {
	const element = section(name);
	act(() => element.focus());
	fireEvent.keyDown(element, {key: key === '' ? 'Backspace' : key});
	fireEvent.input(element, {target: {textContent: key}});
	fireEvent.keyUp(element, {key: key === '' ? 'Backspace' : key});
}

function type(name: string, keys: string) {
	for (const key of keys) press(name, key);
}

function renderForm() {
	const onChange = vi.fn();
	render(<ApiKeyInputForm onChange={onChange} />);
	fireEvent.change(screen.getByRole('textbox', {name: /Tenant ID/}), {target: {value: 'tenant-a'}});
	return onChange;
}

const last = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.lastCall![0];

const SECTIONS = ['Month', 'Day', 'Year', 'Hours', 'Minutes', 'Meridiem'];

/** 12/31/2030 11:30 PM, typed section by section. */
function typeFullDate() {
	type('Month', '12');
	type('Day', '31');
	type('Year', '2030');
	type('Hours', '11');
	type('Minutes', '30');
	type('Meridiem', 'P');
}

describe('a partly typed expiry', () => {
	it('keeps Add off when only the month is typed into the empty field', () => {
		const onChange = renderForm();
		expect(last(onChange).isValid).toBe(true);

		type('Month', '3');

		expect(last(onChange).isValid).toBe(false);
		expect(last(onChange)).not.toHaveProperty('expires_at');
		act(() => section('Month').blur());
		expect(screen.queryByText('Leave empty to never expire')).toBeNull();
	});

	it('keeps Add off when the year is deleted from a full date', () => {
		const onChange = renderForm();
		typeFullDate();
		expect(last(onChange).isValid).toBe(true);
		expect(typeof last(onChange).expires_at).toBe('string');

		press('Year', '');

		expect(last(onChange).isValid).toBe(false);
		expect(last(onChange)).not.toHaveProperty('expires_at');
	});
});

describe('a complete or emptied expiry', () => {
	it('sends the typed instant', () => {
		const onChange = renderForm();
		typeFullDate();
		expect(last(onChange).isValid).toBe(true);
		// The picker keeps no seconds or milliseconds from the moment it was opened.
		expect(last(onChange).expires_at).toBe(new Date(2030, 11, 31, 23, 30).toISOString());
	});

	it('still means "never expires" when every part of a typed date is deleted', () => {
		const onChange = renderForm();
		typeFullDate();
		for (const name of SECTIONS) press(name, '');

		expect(last(onChange).isValid).toBe(true);
		expect(last(onChange)).not.toHaveProperty('expires_at');
		expect(screen.getByText('Leave empty to never expire')).toBeTruthy();
	});
});
