//---------------------------------------------------------
// Objective form projection: a signed whole number for priority (a half-typed
// sign never becomes 0), services as a list left out when empty.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import {createElement} from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {objectiveApplied, objectiveGone} from 'hooks/query/confirmPredicates';
import ObjectiveInputForm, {objectiveFormErrors, objectiveFormToEntry, objectiveToForm, parsePriority} from './ObjectiveInputForm';

describe('objective form', () => {
	it('parses a signed whole number and nothing else', () => {
		expect(parsePriority('-5')).toBe(-5);
		expect(parsePriority(' 12 ')).toBe(12);
		expect(parsePriority('-')).toBeUndefined();
		expect(parsePriority('1.5')).toBeUndefined();
		expect(parsePriority('')).toBeUndefined();
	});

	it('round-trips an objective and leaves empty services out', () => {
		expect(objectiveFormToEntry(objectiveToForm({name: 'gold', priority: 3}))).toEqual({name: 'gold', priority: 3});
		expect(objectiveFormToEntry({name: ' gold ', priority: '-1', services: '10.0.0.1:443, 10.0.0.2:443'})).toEqual({name: 'gold', priority: -1, services: ['10.0.0.1:443', '10.0.0.2:443']});
	});

	it('refuses a half-typed priority instead of sending 0', () => {
		expect(objectiveFormErrors({name: 'gold', priority: '-', services: ''})).toHaveLength(1);
		expect(objectiveFormErrors({name: 'gold', priority: '0', services: ''})).toEqual([]);
	});
});

describe('objective confirmation', () => {
	it('confirms by name, priority and service set, empty services equal to null', () => {
		expect(objectiveApplied({name: 'gold', priority: 3})([{name: 'gold', priority: 3, services: null}])).toBe(true);
		expect(objectiveApplied({name: 'gold', priority: 3})([{name: 'gold', priority: 2}])).toBe(false);
		expect(objectiveApplied({name: 'gold', priority: 0, services: ['b', 'a']})([{name: 'gold', services: ['a', 'b']}])).toBe(true);
		expect(objectiveApplied({name: 'gold', priority: 0, services: ['a']})([{name: 'gold'}])).toBe(false);
		expect(objectiveGone('gold')([{name: 'silver'}])).toBe(true);
		expect(objectiveGone('gold')([{name: 'gold'}])).toBe(false);
	});
});

// A service entry the gateway would store and then match against nothing is
// refused in the form, by name, and keeps the confirm button disabled. An
// objective already stored with such an entry opens saying which one.
describe('objective service entries', () => {
	afterEach(async () => {
		cleanup();
		await i18n.changeLanguage('en');
	});

	const lastCall = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls[fn.mock.calls.length - 1][0];

	it('names the one wrong entry among valid ones, and clears when it is corrected', () => {
		const form = {name: 'gold', priority: '1', services: '10.0.0.1:443, host:443, 10.0.0.2:80'};
		expect(objectiveFormErrors(form)).toEqual(['Not in the form IPv4 address:port (port 1 to 65535): host:443.']);
		expect(objectiveFormErrors({...form, services: '10.0.0.1:443, 10.0.0.3:443, 10.0.0.2:80'})).toEqual([]);
	});

	it('names every wrong entry in one message', () => {
		expect(objectiveFormErrors({name: 'gold', priority: '1', services: '010.0.0.1:443, 10.0.0.1:443, [::1]:443'})).toEqual([
			'Not in the form IPv4 address:port (port 1 to 65535): 010.0.0.1:443, [::1]:443.',
		]);
	});

	it('disables the confirm button while an entry is wrong, and enables it once corrected', () => {
		const onChange = vi.fn();
		render(createElement(ObjectiveInputForm, {existingNames: [], onChange}));
		fireEvent.change(screen.getByLabelText(/^Name/), {target: {value: 'gold'}});
		const services = screen.getByLabelText(/^Services/);
		fireEvent.change(services, {target: {value: '10.0.0.1:443, 10.0.0.1:0443'}});
		expect(lastCall(onChange).isValid).toBe(false);
		expect(screen.getByText(/10\.0\.0\.1:0443/)).toBeTruthy();
		fireEvent.change(services, {target: {value: '10.0.0.1:443, 10.0.0.1:8443'}});
		expect(lastCall(onChange).isValid).toBe(true);
		expect(screen.queryByText(/Not in the form IPv4/)).toBeNull();
	});

	it('opens a stored objective with a wrong entry invalid, naming that entry', () => {
		const onChange = vi.fn();
		render(createElement(ObjectiveInputForm, {initial: {name: 'legacy', priority: 1, services: ['10.0.0.1:443', 'vip-a:443']}, existingNames: ['legacy'], onChange}));
		expect(lastCall(onChange).isValid).toBe(false);
		expect(screen.getByText(/vip-a:443/).textContent).toBe('Not in the form IPv4 address:port (port 1 to 65535): vip-a:443.');
	});

	it('says it in the chosen language', async () => {
		await i18n.changeLanguage('ko');
		expect(objectiveFormErrors({name: 'gold', priority: '1', services: 'host:443'})[0]).toContain('host:443');
		expect(objectiveFormErrors({name: 'gold', priority: '1', services: 'host:443'})[0]).not.toContain('Not in the form');
	});
});
