//---------------------------------------------------------
// shared popup state: what usePopUp writes and who re-renders
// (npm test src/hooks/popupHook.test.tsx)
//
// enableYes must leave the state as it is when the value does
// not change, or a form that reports its validity on every
// render re-renders the dialog around it without end. And the
// popup state must not outlive the test that opened it.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import PopUp from 'components/modal/PopUp';
import {act, cleanup, render, screen} from '@testing-library/react';
import {usePopUp} from 'hooks/popupHook';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {Profiler} from 'react';

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
type PopUpApi = ReturnType<typeof usePopUp>;

// Hands the hook's functions to the test, which calls them inside act().
function Capture({api}: {api: {current?: PopUpApi}}) {
	api.current = usePopUp();
	return null;
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
});

afterEach(cleanup);

//---------------------------------------------------------
// enableYes
//---------------------------------------------------------
describe('usePopUp enableYes', () => {
	it('an unchanged value does not re-render the dialog; a changed value does', () => {
		const api: {current?: PopUpApi} = {};
		let commits = 0;
		render(
			<>
				<Capture api={api} />
				<Profiler id="popup" onRender={() => commits++}>
					<PopUp />
				</Profiler>
			</>,
		);
		act(() => api.current!.openPopUp('Form', 'form-body', 'Save', 'Cancel', () => {}, false));
		expect(screen.getByRole('button', {name: 'Save'})).toHaveProperty('disabled', false);
		const opened = commits;

		// Yes is already enabled: nothing to change.
		act(() => api.current!.enableYes(true));
		expect(commits).toBe(opened);

		// The probe sees a real change.
		act(() => api.current!.enableYes(false));
		expect(commits).toBeGreaterThan(opened);
		expect(screen.getByRole('button', {name: 'Save'})).toHaveProperty('disabled', true);
		const disabled = commits;

		// Yes is already disabled: nothing to change.
		act(() => api.current!.enableYes(false));
		expect(commits).toBe(disabled);
	});
});

//---------------------------------------------------------
// One test's popup does not reach the next test
//---------------------------------------------------------
describe('popup state between tests', () => {
	it('a test may end with its dialog still open', () => {
		const api: {current?: PopUpApi} = {};
		render(
			<>
				<Capture api={api} />
				<PopUp />
			</>,
		);
		act(() => api.current!.openPopUp('Left open', 'left-open-body', 'OK'));
		expect(screen.getByRole('dialog')).toBeTruthy();
	});

	it('the next test starts with no dialog open', () => {
		render(
			<>
				<PopUp />
			</>,
		);
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.queryByText('left-open-body')).toBeNull();
	});
});
