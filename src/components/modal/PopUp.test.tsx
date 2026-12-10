//---------------------------------------------------------
// shared confirm/info dialog contract
// (npm test src/components/modal/PopUp.test.tsx)
//
// Red-first for the dialog rebuild: dismissal (Escape /
// backdrop) with a close reason, dialog naming for screen
// readers, truthful in-flight semantics (dialog stays up and
// locked while handle_yes runs), persistent flows, focus
// management, and the 90vh scroll-body layout guard.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import PopUp from 'components/modal/PopUp';
import userEvent from '@testing-library/user-event';
import {cleanup, render, screen, waitFor} from '@testing-library/react';
import {RecoilRoot} from 'recoil';
import {usePopUp} from 'hooks/popupHook';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {useEffect, useState} from 'react';

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
// The extra opts argument ({persistent, handle_no}) is part of the 
// contract; the cast keeps typecheck green while the tests run red against
// the pre-fix signature.
type OpenArgs = [string, any, string?, string?, (() => void | Promise<void>)?, boolean?, {persistent?: boolean; handle_no?: (reason: string) => void; size?: 'default' | 'wide'}?];

function Opener({args}: {args: OpenArgs}) {
	const {openPopUp} = usePopUp();
	return (
		<button type="button" onClick={() => (openPopUp as any)(...args)}>
			opener
		</button>
	);
}

function renderPopUp(args: OpenArgs) {
	return render(
		<RecoilRoot>
			<Opener args={args} />
			<PopUp />
		</RecoilRoot>,
	);
}

async function openDialog(user: ReturnType<typeof userEvent.setup>, args: OpenArgs) {
	renderPopUp(args);
	await user.click(screen.getByRole('button', {name: 'opener'}));
	return screen.getByRole('dialog');
}

function backdrop(): Element {
	const el = document.querySelector('.MuiBackdrop-root');
	expect(el, 'expected an open modal backdrop').not.toBeNull();
	return el!;
}

// userEvent-driven MUI dialog interactions in jsdom routinely exceed the 5s
// default on a loaded machine; every wait here is event-driven, so the larger
// timeout is headroom only, never added latency.
vi.setConfig({testTimeout: 20_000});

beforeEach(async () => {
	await i18n.changeLanguage('en');
});

afterEach(cleanup);

//---------------------------------------------------------
// Dismissal + close reason (/13)
//---------------------------------------------------------
describe('PopUp dismissal', () => {
	it('Escape closes a normal dialog and calls handle_no("escape") exactly once', async () => {
		const user = userEvent.setup();
		const handle_yes = vi.fn();
		const handle_no = vi.fn();
		await openDialog(user, ['Delete rule', 'Really delete?', 'Yes', 'Cancel', handle_yes, undefined, {handle_no}]);

		await user.keyboard('{Escape}');

		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(handle_no).toHaveBeenCalledTimes(1);
		expect(handle_no).toHaveBeenCalledWith('escape');
		expect(handle_yes).not.toHaveBeenCalled();
	});

	it('backdrop click closes and calls handle_no("backdrop") exactly once', async () => {
		const user = userEvent.setup();
		const handle_yes = vi.fn();
		const handle_no = vi.fn();
		await openDialog(user, ['Delete rule', 'Really delete?', 'Yes', 'Cancel', handle_yes, undefined, {handle_no}]);

		await user.click(backdrop());

		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(handle_no).toHaveBeenCalledTimes(1);
		expect(handle_no).toHaveBeenCalledWith('backdrop');
		expect(handle_yes).not.toHaveBeenCalled();
	});

	it('Cancel button closes with handle_no("no") and never fires handle_yes', async () => {
		const user = userEvent.setup();
		const handle_yes = vi.fn();
		const handle_no = vi.fn();
		await openDialog(user, ['Delete rule', 'Really delete?', 'Yes', 'Cancel', handle_yes, undefined, {handle_no}]);

		await user.click(screen.getByRole('button', {name: 'Cancel'}));

		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(handle_no).toHaveBeenCalledTimes(1);
		expect(handle_no).toHaveBeenCalledWith('no');
		expect(handle_yes).not.toHaveBeenCalled();
	});
});

//---------------------------------------------------------
// Naming for assistive tech 
//---------------------------------------------------------
describe('PopUp dialog semantics', () => {
	it('has aria-labelledby and aria-describedby resolving to the rendered title/body', async () => {
		const user = userEvent.setup();
		const dialog = await openDialog(user, ['Confirm restart', 'The instance will restart now.', 'OK']);

		const labelId = dialog.getAttribute('aria-labelledby');
		const descId = dialog.getAttribute('aria-describedby');
		expect(labelId).toBeTruthy();
		expect(descId).toBeTruthy();
		expect(document.getElementById(labelId!)?.textContent).toContain('Confirm restart');
		expect(document.getElementById(descId!)?.textContent).toContain('The instance will restart now.');
	});
});

//---------------------------------------------------------
// Truthful in-flight semantics (/24)
//---------------------------------------------------------
describe('PopUp busy state', () => {
	it('keeps the dialog up and locked while handle_yes is pending, closes after it resolves', async () => {
		const user = userEvent.setup();
		let resolveAction!: () => void;
		const handle_yes = vi.fn(() => new Promise<void>(resolve => (resolveAction = resolve)));
		await openDialog(user, ['Apply config', 'Apply?', 'Yes', 'Cancel', handle_yes]);

		await user.click(screen.getByRole('button', {name: 'Yes'}));

		// Still open while the action runs; both buttons disabled; Escape inert.
		expect(screen.getByRole('dialog')).toBeTruthy();
		expect(handle_yes).toHaveBeenCalledTimes(1);
		await waitFor(() => {
			for (const b of screen.getAllByRole('button')) {
				if (b.textContent === 'opener') continue;
				expect(b, `button "${b.textContent}" must be disabled while busy`).toHaveProperty('disabled', true);
			}
		});
		await user.keyboard('{Escape}');
		expect(screen.getByRole('dialog')).toBeTruthy();

		// The busy spinner replaces the Yes label, so it must carry an
		// accessible name of its own (axe aria-progressbar-name).
		expect(screen.getByRole('progressbar', {name: 'Loading...'})).toBeTruthy();

		resolveAction();
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});

	it('a rejecting handle_yes still closes the dialog and clears busy (no stuck modal)', async () => {
		const user = userEvent.setup();
		const handle_yes = vi.fn(() => Promise.reject(new Error('backend 500')));
		await openDialog(user, ['Apply config', 'Apply?', 'Yes', 'Cancel', handle_yes]);

		await user.click(screen.getByRole('button', {name: 'Yes'}));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

		// Reopen: dialog must be usable again (busy cleared).
		await user.click(screen.getByRole('button', {name: 'opener'}));
		const yes = await screen.findByRole('button', {name: 'Yes'});
		expect(yes).toHaveProperty('disabled', false);
	});

	it('a handle_yes that opens a follow-up popup leaves the follow-up standing', async () => {
		// The API-key reveal and Success confirmations are opened from INSIDE
		// handle_yes through the same singleton atom; the post-settle close
		// must not tear down the popup that replaced it (the one-time raw key
		// would flash and vanish).
		function ChainedOpener() {
			const {openPopUp} = usePopUp();
			return (
				<button
					type="button"
					onClick={() =>
						openPopUp('Create key', 'create?', 'Add', 'Cancel', async () => {
							await Promise.resolve();
							openPopUp('API Key Created', 'raw-key-shown-once', 'OK');
						})
					}>
					opener
				</button>
			);
		}
		const user = userEvent.setup();
		render(
			<RecoilRoot>
				<ChainedOpener />
				<PopUp />
			</RecoilRoot>,
		);
		await user.click(screen.getByRole('button', {name: 'opener'}));
		await user.click(screen.getByRole('button', {name: 'Add'}));

		await screen.findByText('raw-key-shown-once');
		// Let the settle-close land, then re-assert: the follow-up must survive.
		await new Promise(r => setTimeout(r, 50));
		expect(screen.getByRole('dialog')).toBeTruthy();
		expect(screen.getByText('raw-key-shown-once')).toBeTruthy();
	});

	it('double-clicking Yes fires the action exactly once', async () => {
		const user = userEvent.setup();
		let resolveAction!: () => void;
		const handle_yes = vi.fn(() => new Promise<void>(resolve => (resolveAction = resolve)));
		await openDialog(user, ['Apply config', 'Apply?', 'Yes', 'Cancel', handle_yes]);

		await user.dblClick(screen.getByRole('button', {name: 'Yes'}));
		expect(handle_yes).toHaveBeenCalledTimes(1);

		resolveAction();
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});
});

//---------------------------------------------------------
// Persistent flows (API-key reveal, forced relogin)
//---------------------------------------------------------
describe('PopUp persistent mode', () => {
	it('ignores repeated Escape and backdrop clicks; only the buttons dismiss', async () => {
		const user = userEvent.setup();
		const handle_yes = vi.fn();
		const handle_no = vi.fn();
		await openDialog(user, ['API Key Created', 'copy-me-now', 'OK', undefined, handle_yes, undefined, {persistent: true, handle_no}]);

		for (let i = 0; i < 10; i++) {
			await user.keyboard('{Escape}');
		}
		await user.click(backdrop());

		expect(screen.getByRole('dialog')).toBeTruthy();
		expect(handle_no).not.toHaveBeenCalled();

		await user.click(screen.getByRole('button', {name: 'OK'}));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(handle_yes).toHaveBeenCalledTimes(1);
	});
});

//---------------------------------------------------------
// Focus contract
//---------------------------------------------------------
describe('PopUp focus management', () => {
	it('initial focus lands on Cancel when both buttons exist', async () => {
		const user = userEvent.setup();
		await openDialog(user, ['Delete rule', 'Really delete?', 'Yes', 'Cancel', vi.fn()]);
		await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Cancel'})));
	});

	it('initial focus lands on the sole OK button of an info dialog', async () => {
		const user = userEvent.setup();
		await openDialog(user, ['Success', 'Saved.', 'OK']);
		await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', {name: 'OK'})));
	});

	it('focus returns to the opener after Escape-close', async () => {
		const user = userEvent.setup();
		await openDialog(user, ['Delete rule', 'Really delete?', 'Yes', 'Cancel', vi.fn()]);
		await user.keyboard('{Escape}');
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', {name: 'opener'})));
	});
});

//---------------------------------------------------------
// i18n chrome 
//---------------------------------------------------------
describe('PopUp default labels', () => {
	it('default Yes label goes through i18n (ko shows 예, not the literal "Yes")', async () => {
		await i18n.changeLanguage('ko');
		const user = userEvent.setup();
		renderPopUp(['제목', '내용']);
		await user.click(screen.getByRole('button', {name: 'opener'}));

		expect(screen.queryByRole('button', {name: 'Yes'})).toBeNull();
		expect(screen.getByRole('button', {name: '예'})).toBeTruthy();
	});
});

//---------------------------------------------------------
// 90vh scroll-body layout guard (fixed real below-the-fold
// bugs — IPsec/LB dialogs at 1512×741; must survive the
// Modal→Dialog rebuild)
//---------------------------------------------------------
describe('PopUp scroll-body layout', () => {
	it('keeps the 90vh flex column with an internally scrolling body', async () => {
		const user = userEvent.setup();
		const dialog = await openDialog(user, ['Tall form', <div style={{height: 5000}}>tall</div>, 'Yes', 'Cancel', vi.fn()]);

		// The styled surface is the dialog element itself or a wrapper inside it.
		const surfaces = [dialog, ...Array.from(dialog.querySelectorAll('*'))] as HTMLElement[];
		const column = surfaces.find(el => {
			const cs = getComputedStyle(el);
			return cs.maxHeight === '90vh' && cs.display === 'flex' && cs.flexDirection === 'column';
		});
		expect(column, 'a 90vh flex-column dialog surface must exist').toBeTruthy();

		const body = surfaces.find(el => {
			const cs = getComputedStyle(el);
			return cs.overflowY === 'auto' && cs.minHeight === '0px';
		});
		expect(body, 'an internally scrolling body (overflow-y auto, min-height 0) must exist').toBeTruthy();
	});
});

//---------------------------------------------------------
// Size variants (wide opt-in for heavy forms)
//---------------------------------------------------------
describe('PopUp size variants', () => {
	function surfaceWidth(dialog: HTMLElement): string {
		const surfaces = [dialog, ...Array.from(dialog.querySelectorAll('*'))] as HTMLElement[];
		const surface = surfaces.find(el => {
			const cs = getComputedStyle(el);
			return cs.maxHeight === '90vh' && cs.display === 'flex';
		});
		expect(surface, 'the styled dialog surface must exist').toBeTruthy();
		return getComputedStyle(surface!).width;
	}

	it('defaults to the 500px confirm width when no size is passed', async () => {
		const user = userEvent.setup();
		const dialog = await openDialog(user, ['Confirm', 'sure?', 'Yes', 'Cancel', vi.fn()]);
		expect(surfaceWidth(dialog)).toBe('500px');
	});

	it('opts into 880px for size:"wide"', async () => {
		const user = userEvent.setup();
		const dialog = await openDialog(user, ['Heavy form', <div>form</div>, 'Create', 'Cancel', vi.fn(), false, {size: 'wide'}]);
		expect(surfaceWidth(dialog)).toBe('880px');
	});

	it('a default dialog opened AFTER a wide one is 500px again (no sticky size)', async () => {
		const user = userEvent.setup();
		function TwoOpeners() {
			const {openPopUp} = usePopUp();
			return (
				<>
					<button type="button" onClick={() => (openPopUp as any)('Wide', 'w', 'OK', 'Cancel', vi.fn(), false, {size: 'wide'})}>
						open-wide
					</button>
					<button type="button" onClick={() => (openPopUp as any)('Plain', 'p', 'OK', 'Cancel', vi.fn())}>
						open-plain
					</button>
				</>
			);
		}
		render(
			<RecoilRoot>
				<TwoOpeners />
				<PopUp />
			</RecoilRoot>,
		);

		await user.click(screen.getByRole('button', {name: 'open-wide'}));
		expect(surfaceWidth(screen.getByRole('dialog'))).toBe('880px');
		await user.keyboard('{Escape}');
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

		await user.click(screen.getByRole('button', {name: 'open-plain'}));
		expect(surfaceWidth(screen.getByRole('dialog'))).toBe('500px');
	});
});

//---------------------------------------------------------
// "Not done, stay open": an action may resolve to 'keep-open'
//---------------------------------------------------------
describe('PopUp keep-open', () => {
	// A form whose typed value lives in its own state, and that counts its
	// mounts: a remount would lose the value and bump the count.
	const mounts = {count: 0};
	function Field() {
		const [value, setValue] = useState('');
		useEffect(() => {
			mounts.count++;
		}, []);
		return <input aria-label="field" value={value} onChange={e => setValue(e.target.value)} />;
	}

	beforeEach(() => {
		mounts.count = 0;
	});

	it('stays open with the same mounted contents, leaves busy, and Yes runs again exactly once', async () => {
		const user = userEvent.setup();
		// The second run stays pending until released, so a double click has
		// to be refused by the busy state, not outrun by a fast action.
		let releaseSecond!: () => void;
		const handle_yes = vi
			.fn<() => Promise<'keep-open'>>()
			.mockResolvedValueOnce('keep-open')
			.mockImplementationOnce(() => new Promise(r => (releaseSecond = () => r('keep-open'))));
		const handle_no = vi.fn();
		await openDialog(user, ['Form', <Field />, 'Save', 'Cancel', handle_yes as any, false, {handle_no}]);
		await user.type(screen.getByRole('textbox', {name: 'field'}), 'typed');

		await user.click(screen.getByRole('button', {name: 'Save'}));
		await waitFor(() => expect(screen.getByRole('button', {name: 'Save'})).toHaveProperty('disabled', false));

		expect(handle_yes).toHaveBeenCalledTimes(1);
		expect(screen.getByRole('dialog')).toBeTruthy();
		expect(screen.queryByRole('progressbar')).toBeNull();
		expect((screen.getByRole('textbox', {name: 'field'}) as HTMLInputElement).value).toBe('typed');
		expect(mounts.count).toBe(1);
		expect(screen.getByRole('button', {name: 'Cancel'})).toHaveProperty('disabled', false);

		await user.dblClick(screen.getByRole('button', {name: 'Save'}));
		expect(handle_yes).toHaveBeenCalledTimes(2);
		releaseSecond();
		await waitFor(() => expect(screen.getByRole('button', {name: 'Save'})).toHaveProperty('disabled', false));
		expect(handle_yes).toHaveBeenCalledTimes(2);
		expect((screen.getByRole('textbox', {name: 'field'}) as HTMLInputElement).value).toBe('typed');

		await user.click(screen.getByRole('button', {name: 'Cancel'}));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(handle_no).toHaveBeenCalledTimes(1);
		expect(handle_no).toHaveBeenCalledWith('no');
	});

	it('keeps Yes disabled after keep-open when the form had disabled it', async () => {
		const user = userEvent.setup();
		function Disabler() {
			const {openPopUp, enableYes} = usePopUp();
			return (
				<button
					type="button"
					onClick={() =>
						openPopUp('Form', 'f', 'Save', 'Cancel', async () => {
							enableYes(false);
							return 'keep-open' as const;
						})
					}>
					opener
				</button>
			);
		}
		render(
			<RecoilRoot>
				<Disabler />
				<PopUp />
			</RecoilRoot>,
		);
		await user.click(screen.getByRole('button', {name: 'opener'}));
		await user.click(screen.getByRole('button', {name: 'Save'}));
		await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
		expect(screen.getByRole('dialog')).toBeTruthy();
		expect(screen.getByRole('button', {name: 'Save'})).toHaveProperty('disabled', true);
		expect(screen.getByRole('button', {name: 'Cancel'})).toHaveProperty('disabled', false);
	});

	it('Escape closes the dialog again after keep-open', async () => {
		const user = userEvent.setup();
		const handle_no = vi.fn();
		await openDialog(user, ['Form', 'f', 'Save', 'Cancel', (async () => 'keep-open') as any, false, {handle_no}]);
		await user.click(screen.getByRole('button', {name: 'Save'}));
		await waitFor(() => expect(screen.getByRole('button', {name: 'Save'})).toHaveProperty('disabled', false));

		await user.keyboard('{Escape}');
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(handle_no).toHaveBeenCalledWith('escape');
	});

	it('a follow-up popup opened by the action wins over keep-open', async () => {
		function ChainedOpener() {
			const {openPopUp} = usePopUp();
			return (
				<button
					type="button"
					onClick={() =>
						openPopUp('Form', 'f', 'Save', 'Cancel', async () => {
							openPopUp('Follow-up', 'follow-up-text', 'OK');
							return 'keep-open' as const;
						})
					}>
					opener
				</button>
			);
		}
		const user = userEvent.setup();
		render(
			<RecoilRoot>
				<ChainedOpener />
				<PopUp />
			</RecoilRoot>,
		);
		await user.click(screen.getByRole('button', {name: 'opener'}));
		await user.click(screen.getByRole('button', {name: 'Save'}));

		await screen.findByText('follow-up-text');
		await new Promise(r => setTimeout(r, 50));
		expect(screen.queryByText('f')).toBeNull();
		expect(screen.getByRole('button', {name: 'OK'})).toHaveProperty('disabled', false);
	});

	it("the first action's settle leaves alone a follow-up whose own action is running", async () => {
		let settleFirst!: () => void;
		let settleSecond!: () => void;
		function ChainedOpener() {
			const {openPopUp} = usePopUp();
			return (
				<button
					type="button"
					onClick={() =>
						openPopUp('First', 'first-body', 'Go', 'Cancel', async () => {
							openPopUp('Second', 'second-body', 'Confirm', 'Cancel', () => new Promise<void>(r => (settleSecond = r)));
							await new Promise<void>(r => (settleFirst = r));
						})
					}>
					opener
				</button>
			);
		}
		const user = userEvent.setup();
		render(
			<RecoilRoot>
				<ChainedOpener />
				<PopUp />
			</RecoilRoot>,
		);
		await user.click(screen.getByRole('button', {name: 'opener'}));
		await user.click(screen.getByRole('button', {name: 'Go'}));
		await screen.findByText('second-body');
		await user.click(screen.getByRole('button', {name: 'Confirm'}));
		expect(screen.getByRole('progressbar', {name: 'Loading...'})).toBeTruthy();

		// The first action settles while the second one still runs.
		settleFirst();
		await new Promise(r => setTimeout(r, 50));
		expect(screen.getByText('second-body')).toBeTruthy();
		expect(screen.getByRole('progressbar', {name: 'Loading...'})).toBeTruthy();
		expect(screen.getByRole('button', {name: 'Cancel'})).toHaveProperty('disabled', true);

		settleSecond();
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});
});
