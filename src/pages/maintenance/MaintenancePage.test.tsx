//---------------------------------------------------------
// Operator maintenance page.
//
// What these pin:
//   - maintenance is not shown as a drain unless inference is refused;
//   - a read that failed shows no state and offers no Enter;
//   - nothing resumes on its own — a run-out window is reported, and Resume
//     is sent only when an operator confirms it;
//   - a change is reported from the read-back, and an accepted change whose
//     read-back fails is not called a success;
//   - a change that did not go through keeps the dialog, with the error over
//     it, only while the read-back shows the state unchanged; otherwise the
//     dialog closes and says what the gateway reports;
//   - a viewer sees the state and neither control.
//---------------------------------------------------------
import 'locales/i18n';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import MaintenancePage from './MaintenancePage';

type Popup = {title: string; contents: unknown; yes?: string; onYes?: () => unknown};

const state = vi.hoisted(() => ({
	query: {} as Record<string, unknown>,
	afterRefetch: undefined as unknown,
	refetchFails: false,
	canWrite: true,
	popups: [] as Popup[],
	enter: vi.fn(),
	leave: vi.fn(),
	invalidated: [] as unknown[],
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 5, name: 'gw'})}));
vi.mock('hooks/query/oamHooks', () => ({useRole: () => ({can_write_gateway: state.canWrite})}));
vi.mock('hooks/popupHook', () => ({
	usePopUp: () => ({
		openPopUp: (title: string, contents: unknown, yes?: string, _no?: string, onYes?: () => unknown) => {
			state.popups.push({title, contents, yes, onYes});
		},
	}),
}));
vi.mock('@tanstack/react-query', async importOriginal => ({
	...(await importOriginal<typeof import('@tanstack/react-query')>()),
	useQueryClient: () => ({invalidateQueries: (arg: unknown) => state.invalidated.push(arg)}),
}));
vi.mock('hooks/query/maintenanceHooks', async importOriginal => ({
	...(await importOriginal<typeof import('hooks/query/maintenanceHooks')>()),
	useMaintenance: () => ({
		...state.query,
		refetch: async () => (state.refetchFails ? {isError: true, data: state.query.data} : {isError: false, data: state.afterRefetch ?? state.query.data}),
	}),
}));
vi.mock('connector/instance/maintenance', async importOriginal => ({
	...(await importOriginal<typeof import('connector/instance/maintenance')>()),
	request_enter_maintenance: state.enter,
	request_leave_maintenance: state.leave,
}));

const read = (data: Record<string, unknown>) => ({data, receivedAtMs: Date.now()});
const loaded = (data: Record<string, unknown>) => ({data: read(data), error: null, dataUpdatedAt: Date.now(), isFetching: false, isPending: false});
const failed = (status: number) => ({data: undefined, error: Object.assign(new Error('x'), {status, name: 'ApiError'}), dataUpdatedAt: 0, isFetching: false, isPending: false});

const ACTIVE = {state: 'active', refusing_new_config: false, refusing_new_inference: false, in_flight_streams: 0, elapsed_seconds: 0, drain_deadline_exceeded: false, cancellable: true};
const DRAINING = {
	state: 'maintenance',
	operation_id: 'op-7',
	refusing_new_config: true,
	refusing_new_inference: true,
	in_flight_requests: 3,
	in_flight_streams: 1,
	entered_at: '2026-10-07T10:00:00Z',
	elapsed_seconds: 42,
	drain_timeout_seconds: 60,
	drain_deadline_exceeded: false,
	cancellable: true,
};

const statOf = (label: string) => screen.getByText(label).parentElement?.lastElementChild?.textContent;
const button = (name: string) => screen.queryByRole('button', {name});
const lastPopup = () => state.popups[state.popups.length - 1];
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
/** What the operator is told after the dialog's action: the error popup, and any message opened after the dialog. */
const shownText = () => [errorDialog()?.textContent ?? '', ...state.popups.slice(1).map(popup => String(popup.contents))].join(' ');
const WINDOW_NOT_CONFIRMED = 'The gateway is in maintenance, but the requested drain window is not confirmed.';
const STATE_NOT_KNOWN = 'The request was not confirmed, and the maintenance state could not be read back, so it is not known.';
const REFUSED_WITH_WAIT = {status: 'unavailable', code: 'maintenance.unavailable', localeKey: 'The service is temporarily unavailable. Please try again later.', retryable: true, httpStatus: 503, retryAfterSeconds: 5};
const NO_ANSWER = {status: 'unknown', code: 'maintenance.outcome_unknown', localeKey: 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.', retryable: false};

/** Open Enter, type the window (if any) into the dialog's form, and confirm. */
async function enterWith(windowText: string) {
	fireEvent.click(button('Enter Maintenance')!);
	const confirm = lastPopup();
	const form = render(<>{confirm.contents as never}</>);
	if (windowText) fireEvent.change(form.getByLabelText('Drain window (seconds, optional)'), {target: {value: windowText}});
	return confirm.onYes!();
}

afterEach(() => {
	cleanup();
	state.query = {};
	state.afterRefetch = undefined;
	state.refetchFails = false;
	state.canWrite = true;
	state.popups = [];
	state.invalidated = [];
	state.enter.mockReset();
	state.leave.mockReset();
});

describe('MaintenancePage state', () => {
	it('shows an active gateway and offers Enter only', () => {
		state.query = loaded(ACTIVE);
		render(<MaintenancePage />);
		expect(screen.getByTestId('maintenance-state').textContent).toContain('Active: the gateway accepts');
		expect(statOf('Refusing new inference requests')).toBe('No');
		expect(statOf('Executing inference requests')).toBe('0');
		expect(button('Enter Maintenance')).not.toBeNull();
		expect(button('Resume')).toBeNull();
	});

	it('shows a drain with its counters and episode, and offers Resume only', () => {
		state.query = loaded(DRAINING);
		render(<MaintenancePage />);
		expect(screen.getByTestId('maintenance-state').textContent).toContain('In maintenance, draining');
		expect(statOf('Executing inference requests')).toBe('3');
		expect(statOf('Open streaming sessions')).toBe('1');
		expect(statOf('Operation ID')).toBe('op-7');
		expect(statOf('Elapsed (seconds)')).toBe('42');
		expect(statOf('Drain window (seconds)')).toBe('60');
		expect(button('Resume')).not.toBeNull();
		expect(button('Enter Maintenance')).toBeNull();
	});

	it('does not call maintenance a drain when inference is not refused', () => {
		state.query = loaded({...DRAINING, refusing_new_inference: false, in_flight_requests: undefined});
		render(<MaintenancePage />);
		const text = screen.getByTestId('maintenance-state').textContent ?? '';
		expect(text).toContain('NOT being refused');
		expect(text).not.toContain('In maintenance, draining');
	});

	it('reports a run-out window and sends nothing', () => {
		state.query = loaded({...DRAINING, drain_deadline_exceeded: true});
		render(<MaintenancePage />);
		expect(screen.getByTestId('maintenance-state').textContent).toContain('drain window has run out');
		expect(statOf('Drain window run out')).toBe('Yes');
		expect(state.leave).not.toHaveBeenCalled();
		expect(state.popups).toHaveLength(0);
	});

	it.each([503, 403])('shows no state and no control when the read fails with %i', status => {
		state.query = failed(status);
		render(<MaintenancePage />);
		expect(screen.queryByTestId('maintenance-state')).toBeNull();
		expect(screen.queryByText(/Active: the gateway accepts/)).toBeNull();
		expect(button('Enter Maintenance')).toBeNull();
		expect(button('Resume')).toBeNull();
	});

	it('keeps Resume and withholds Enter on a state kept from before a failed refresh', () => {
		state.query = {...loaded(DRAINING), error: Object.assign(new Error('x'), {status: 503, name: 'ApiError'})};
		render(<MaintenancePage />);
		expect(button('Resume')).not.toBeNull();
		cleanup();
		state.query = {...loaded(ACTIVE), error: Object.assign(new Error('x'), {status: 503, name: 'ApiError'})};
		render(<MaintenancePage />);
		expect(button('Enter Maintenance')).toHaveProperty('disabled', true);
	});

	it('gives a viewer the state and neither control', () => {
		state.canWrite = false;
		state.query = loaded(DRAINING);
		render(<MaintenancePage />);
		expect(statOf('Executing inference requests')).toBe('3');
		expect(button('Resume')).toBeNull();
		expect(button('Enter Maintenance')).toBeNull();
		expect(screen.getByText(/needs the operator or administrator role/)).not.toBeNull();
	});
});

describe('MaintenancePage changes', () => {
	it('resumes only after the operator confirms, and reports the read-back', async () => {
		state.query = loaded(DRAINING);
		state.afterRefetch = read(ACTIVE);
		state.leave.mockResolvedValue({status: 'confirmed', code: 'maintenance.leave', localeKey: 'x', retryable: false});
		render(<MaintenancePage />);
		fireEvent.click(button('Resume')!);
		expect(state.leave).not.toHaveBeenCalled();
		await lastPopup().onYes!();
		expect(state.leave).toHaveBeenCalledTimes(1);
		expect(lastPopup().title).toBe('Success');
		expect(state.invalidated).toContainEqual({queryKey: ['instance', 'diagnostics', 5]});
	});

	it('does not call an accepted resume a success when the read-back fails', async () => {
		state.query = loaded(DRAINING);
		state.refetchFails = true;
		state.leave.mockResolvedValue({status: 'confirmed', code: 'maintenance.leave', localeKey: 'x', retryable: false});
		render(<MaintenancePage />);
		fireEvent.click(button('Resume')!);
		await lastPopup().onYes!();
		expect(lastPopup().title).toBe('Warning');
		expect(String(lastPopup().contents)).toContain('could not be read back');
	});

	it('does not call an accepted resume a success when the gateway still reports maintenance', async () => {
		state.query = loaded(DRAINING);
		state.leave.mockResolvedValue({status: 'confirmed', code: 'maintenance.leave', localeKey: 'x', retryable: false});
		render(<MaintenancePage />);
		fireEvent.click(button('Resume')!);
		await lastPopup().onYes!();
		expect(lastPopup().title).toBe('Warning');
		expect(String(lastPopup().contents)).toContain('maintenance');
	});

	it('keeps the resume dialog with the error over it when a refused resume leaves the gateway in maintenance', async () => {
		state.query = loaded(DRAINING);
		state.leave.mockResolvedValue(REFUSED_WITH_WAIT);
		render(<MaintenancePage />);
		fireEvent.click(button('Resume')!);
		expect(await lastPopup().onYes!()).toBe('keep-open');
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain('Maintenance was not ended');
		expect(errorDialog()!.textContent).toContain('Try again in 5 s.');
		expect(state.popups).toHaveLength(1);
	});

	it('closes the resume dialog with the read-back when the gateway is active after a resume that was not confirmed', async () => {
		state.query = loaded(DRAINING);
		state.afterRefetch = read(ACTIVE);
		state.leave.mockResolvedValue(NO_ANSWER);
		render(<MaintenancePage />);
		fireEvent.click(button('Resume')!);
		expect(await lastPopup().onYes!()).not.toBe('keep-open');
		await waitFor(() => expect(shownText()).toContain('The gateway is active.'));
		expect(shownText()).not.toContain('Maintenance was not ended');
	});

	it('closes the resume dialog and says the state is not known when the read-back after a refused resume fails', async () => {
		state.query = loaded(DRAINING);
		state.refetchFails = true;
		state.leave.mockResolvedValue(REFUSED_WITH_WAIT);
		render(<MaintenancePage />);
		fireEvent.click(button('Resume')!);
		expect(await lastPopup().onYes!()).not.toBe('keep-open');
		await waitFor(() => expect(shownText()).toContain(STATE_NOT_KNOWN));
		expect(shownText()).not.toContain('was accepted');
	});

	it.each([
		['no state', {}, 'Not reported'],
		['a state this page does not know', {...DRAINING, state: 'paused'}, 'paused'],
	])('closes the resume dialog and names the state when a resume that was not confirmed reads back %s', async (_name, after, named) => {
		state.query = loaded(DRAINING);
		state.afterRefetch = read(after);
		state.leave.mockResolvedValue(REFUSED_WITH_WAIT);
		render(<MaintenancePage />);
		fireEvent.click(button('Resume')!);
		expect(await lastPopup().onYes!()).not.toBe('keep-open');
		await waitFor(() => expect(shownText()).toContain(`The gateway reported a maintenance state this UI does not know: ${named}.`));
		expect(shownText()).toContain('Try again in 5 s.');
		expect(shownText()).not.toContain('Maintenance was not ended');
		expect(shownText()).not.toContain('The gateway is active.');
	});

	it('enters with the declared window and reports the read-back', async () => {
		state.query = loaded(ACTIVE);
		state.afterRefetch = read(DRAINING);
		state.enter.mockResolvedValue({status: 'confirmed', code: 'maintenance.enter', localeKey: 'x', retryable: false});
		render(<MaintenancePage />);
		fireEvent.click(button('Enter Maintenance')!);
		const confirm = lastPopup();
		const form = render(<>{confirm.contents as never}</>);
		fireEvent.change(form.getByLabelText('Drain window (seconds, optional)'), {target: {value: '90'}});
		await confirm.onYes!();
		await waitFor(() => expect(state.enter).toHaveBeenCalledWith({id: 5, name: 'gw'}, 90));
		expect(lastPopup().title).toBe('Success');
	});

	it('keeps the form when the window is not whole seconds, and sends nothing', async () => {
		state.query = loaded(ACTIVE);
		render(<MaintenancePage />);
		expect(await enterWith('1.5')).toBe('keep-open');
		expect(state.enter).not.toHaveBeenCalled();
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain('The drain window must be a whole number of seconds.');
		expect(state.popups).toHaveLength(1);
	});

	it('keeps the form with the error over it when the gateway is still active after a refused enter', async () => {
		state.query = loaded(ACTIVE);
		state.afterRefetch = read(ACTIVE);
		state.enter.mockResolvedValue(REFUSED_WITH_WAIT);
		render(<MaintenancePage />);
		expect(await enterWith('90')).toBe('keep-open');
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain('Maintenance was not entered.');
		expect(errorDialog()!.textContent).toContain('Try again in 5 s.');
		expect(state.popups).toHaveLength(1);
	});

	it.each([
		['the declared window', '90', 90],
		['no window', '', undefined],
	])('closes with the read-back when an enter that was not confirmed finds maintenance with %s', async (_name, typed, reported) => {
		state.query = loaded(ACTIVE);
		state.afterRefetch = read({...DRAINING, drain_timeout_seconds: reported});
		state.enter.mockResolvedValue(NO_ANSWER);
		render(<MaintenancePage />);
		expect(await enterWith(typed)).not.toBe('keep-open');
		await waitFor(() => expect(shownText()).toContain('The gateway is in maintenance.'));
		expect(shownText()).not.toContain('Maintenance was not entered');
		expect(shownText()).not.toContain(WINDOW_NOT_CONFIRMED);
	});

	it.each([
		['another window', 60],
		['no window reported', undefined],
	])('closes and says the requested window is not confirmed when an enter that was not confirmed finds maintenance with %s', async (_name, reported) => {
		state.query = loaded(ACTIVE);
		state.afterRefetch = read({...DRAINING, drain_timeout_seconds: reported});
		state.enter.mockResolvedValue(NO_ANSWER);
		render(<MaintenancePage />);
		expect(await enterWith('90')).not.toBe('keep-open');
		await waitFor(() => expect(shownText()).toContain(WINDOW_NOT_CONFIRMED));
		expect(shownText()).not.toContain('Maintenance was not entered');
	});

	it('closes and says the state is not known when the read-back after a refused enter fails', async () => {
		state.query = loaded(ACTIVE);
		state.refetchFails = true;
		state.enter.mockResolvedValue(REFUSED_WITH_WAIT);
		render(<MaintenancePage />);
		expect(await enterWith('90')).not.toBe('keep-open');
		await waitFor(() => expect(shownText()).toContain(STATE_NOT_KNOWN));
		expect(shownText()).not.toContain('was accepted');
		expect(shownText()).not.toContain('Maintenance was not entered');
	});
});
