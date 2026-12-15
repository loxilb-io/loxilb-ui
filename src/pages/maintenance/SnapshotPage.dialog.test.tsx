//---------------------------------------------------------
// Snapshot dialogs: what the operator is left with when a take, an upload,
// a schedule save or a typed delete does not go through.
//
// Errors open the page's error popup over the form, never a second dialog in
// its place. A refusal (4xx) keeps the form as typed, with the server's own
// detail and the wait it named. A take or an upload that failed after it may
// have been written (a server error, an answer that could not be read, no
// answer) closes, reads the list again and says a snapshot may have been
// stored: sending the same form again would make a second one. A schedule save
// is an upsert, so the form stays on any failure and the schedule is read
// again. A typed delete keeps the form on a refusal; a snapshot that is gone
// closes it and the list is read again.
//
// The page, the shared dialog and the real forms are mounted; the snapshot
// connector, the queries and the table are stubbed.
//---------------------------------------------------------
import 'locales/i18n';
import i18n from 'i18next';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {RecoilRoot} from 'recoil';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {getStableHash} from 'common';
import PopUp from 'components/modal/PopUp';
import {OpResult} from 'connector/fetcher/opResult';
import * as api from 'connector/oam/snapshotApi';
import SnapshotPage from './SnapshotPage';

//---------------------------------------------------------
// Stubs
//---------------------------------------------------------
const env = vi.hoisted(() => ({
	list: undefined as any,
	schedule: undefined as any,
	invalidate: undefined as any,
}));

vi.mock('hooks/instanceHook', () => ({useInstanceFromURL: () => ({id: 1, name: 'gw', version: 'v1'})}));
vi.mock('hooks/query/oamHooks', () => ({useRole: () => ({can_manage_config: true})}));
vi.mock('hooks/query/snapshotHooks', () => ({
	useSnapshots: () => env.list,
	useSnapshotSchedule: () => env.schedule,
	useInvalidateSnapshots: () => env.invalidate,
}));
vi.mock('components/table/maintenance/SnapshotTable', () => ({
	default: ({onChangeSelectedRows}: {onChangeSelectedRows: (ids: number[]) => void}) => (
		<button type="button" onClick={() => onChangeSelectedRows([getStableHash('snap-1')])}>
			table-select
		</button>
	),
}));
vi.mock('components/snapshot/RestoreWizard', () => ({default: () => null}));
vi.mock('connector/oam/snapshotApi', async importOriginal => ({
	...(await importOriginal<object>()),
	request_take_snapshot: vi.fn(),
	request_upload_snapshot: vi.fn(),
	request_put_snapshot_schedule: vi.fn(),
	request_delete_snapshot: vi.fn(),
	request_patch_snapshot: vi.fn(),
}));

const take = vi.mocked(api.request_take_snapshot);
const upload = vi.mocked(api.request_upload_snapshot);
const saveSchedule = vi.mocked(api.request_put_snapshot_schedule);
const remove = vi.mocked(api.request_delete_snapshot);
const patch = vi.mocked(api.request_patch_snapshot);

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const result = (status: OpResult['status'], code: string, httpStatus: number | undefined, localeKey: string, extra: Partial<OpResult> = {}): OpResult<any> => ({status, code, localeKey, retryable: false, httpStatus, ...extra});
const FAILED = 'The operation could not be completed.';
const UNKNOWN = 'No answer came back, so it is not known whether this change was applied. Check the current state before sending it again.';
const MAY_BE_STORED = 'The snapshot may have been stored anyway. Sending it again makes a second snapshot.';
const NOT_PINNED = 'If it was stored, it is not pinned. Check the list and pin it before upgrading.';

const ROW = {id: 'snap-1', name: 'before-upgrade', pinned: false, checksum_ok: true};
const LIST_OK = {data: {data: [ROW]}, error: null, dataUpdatedAt: 1, isLoading: false, isError: false};
const SCHEDULE_OK = {data: {enabled: false, interval_hours: 24, retain_count: 10}, error: null, dataUpdatedAt: 1, isLoading: false, isError: false};

// Answers after which a stored snapshot cannot be ruled out.
const MAY_HAVE_STORED: [string, OpResult<any>][] = [
	['a server error (500)', result('failed', 'snapshot.take.failed', 500, FAILED, {rawDetail: 'snapshot read-back failed'})],
	['a success answer that could not be read', result('failed', 'snapshot.take.parse_error', 200, FAILED)],
	['a success answer that reports a failure', result('failed', 'snapshot.take.reported_failure', 200, FAILED)],
	['no answer', result('unknown', 'snapshot.take.outcome_unknown', undefined, UNKNOWN)],
];
// Refusals: nothing was stored.
const REFUSALS: [string, OpResult<any>][] = [
	['refused as invalid (400)', result('invalid', 'snapshot.take.rejected', 400, 'The request was rejected as invalid.', {rawDetail: 'name must not contain spaces'})],
	['a conflict (409)', result('invalid', 'snapshot.take.conflict', 409, 'The request conflicts with an existing item.', {rawDetail: 'another snapshot operation is in progress'})],
];

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
vi.setConfig({testTimeout: 30_000});

function mount() {
	return render(
		<RecoilRoot>
			<SnapshotPage />
			<PopUp />
		</RecoilRoot>,
	);
}

/** The shared dialog (not the error popup, which is a dialog too). */
const formDialog = () => (document.getElementById('app-dialog-body')?.closest('[role="dialog"]') as HTMLElement | undefined) ?? null;
const errorDialog = () => screen.queryAllByRole('dialog').find(dialog => dialog.getAttribute('aria-labelledby') === 'app-error-dialog-title') ?? null;
/** A form is open when the shared dialog holds an input; a message popup holds none. */
const formInput = () => document.querySelector('#app-dialog-body input') as HTMLInputElement | null;
const yesButton = (name: string) => within(formDialog()!).getByRole('button', {name});

async function dismissError(user: ReturnType<typeof userEvent.setup>) {
	await user.click(within(errorDialog()!).getByRole('button', {name: 'OK'}));
	await waitFor(() => expect(errorDialog()).toBeNull());
}

async function openTake(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'Take Snapshot'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	await user.type(within(formDialog()!).getByLabelText(/^Name/), 'before-upgrade');
	await waitFor(() => expect(yesButton('Take Snapshot')).toHaveProperty('disabled', false));
}

const FILE = new File(['{"schema_version":"1.8"}'], 'gw-backup.json', {type: 'application/json'});

async function openUpload(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'Upload'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	fireEvent.change(within(formDialog()!).getByLabelText('Snapshot document file'), {target: {files: [FILE]}});
	await waitFor(() => expect(yesButton('Upload')).toHaveProperty('disabled', false));
}

async function openDelete(user: ReturnType<typeof userEvent.setup>) {
	await user.click(screen.getByRole('button', {name: 'table-select'}));
	await user.click(screen.getByRole('button', {name: 'Delete'}));
	await waitFor(() => expect(formDialog()).not.toBeNull());
	await user.type(within(formDialog()!).getByLabelText(/^Type the snapshot name to confirm/), ROW.name);
	await waitFor(() => expect(yesButton('Delete')).toHaveProperty('disabled', false));
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
	env.list = LIST_OK;
	env.schedule = SCHEDULE_OK;
	env.invalidate = vi.fn(async () => undefined);
	take.mockReset();
	upload.mockReset();
	saveSchedule.mockReset();
	remove.mockReset();
	patch.mockReset();
});

afterEach(cleanup);

//---------------------------------------------------------
// Take
//---------------------------------------------------------
describe('snapshot take', () => {
	it('pin: a confirmed take closes with the success text and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openTake(user);
		take.mockResolvedValueOnce(result('confirmed', 'snapshot.take.ok', 201, 'Operation completed successfully.', {data: {...ROW}}));

		await user.click(yesButton('Take Snapshot'));
		await screen.findByText('Snapshot "before-upgrade" created.');
		expect(formInput()).toBeNull();
		expect(env.invalidate).toHaveBeenCalled();
	});

	it.each(REFUSALS)('keeps the form as typed after %s, with the server detail over it', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openTake(user);
		take.mockResolvedValueOnce(answer);

		await user.click(yesButton('Take Snapshot'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		const text = errorDialog()!.textContent ?? '';
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(answer.rawDetail);
		expect((within(formDialog()!).getByLabelText(/^Name/) as HTMLInputElement).value).toBe('before-upgrade');

		await dismissError(user);
		take.mockResolvedValueOnce(result('confirmed', 'snapshot.take.ok', 201, 'Operation completed successfully.', {data: {...ROW}}));
		await user.click(yesButton('Take Snapshot'));
		await screen.findByText('Snapshot "before-upgrade" created.');
		expect(take).toHaveBeenCalledTimes(2);
	});

	it('a take refused with a wait keeps the form and shows the wait the server named', async () => {
		const user = userEvent.setup();
		mount();
		await openTake(user);
		take.mockResolvedValueOnce(result('denied', 'snapshot.take.rate_limited', 429, 'Too many requests. Please try again later.', {retryable: true, retryAfterSeconds: 5}));

		await user.click(yesButton('Take Snapshot'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain('Try again in 5 s.');
		expect((within(formDialog()!).getByLabelText(/^Name/) as HTMLInputElement).value).toBe('before-upgrade');
	});

	// The backend stores a snapshot only after the gateway answered it; a 503
	// comes before that, so nothing was stored.
	it('a take answered unavailable (503) keeps the form as typed and does not say a snapshot may have been stored', async () => {
		const user = userEvent.setup();
		mount();
		await openTake(user);
		take.mockResolvedValueOnce(result('unavailable', 'snapshot.take.unavailable', 503, 'The service is temporarily unavailable. Please try again later.', {retryable: true}));

		await user.click(yesButton('Take Snapshot'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain('The service is temporarily unavailable. Please try again later.');
		expect(document.body.textContent).not.toContain(MAY_BE_STORED);
		expect((within(formDialog()!).getByLabelText(/^Name/) as HTMLInputElement).value).toBe('before-upgrade');
	});

	it.each(MAY_HAVE_STORED)('after %s the form closes, the list is read again, and it says a snapshot may have been stored', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openTake(user);
		take.mockResolvedValueOnce(answer);

		await user.click(yesButton('Take Snapshot'));
		await waitFor(() => expect(document.body.textContent).toContain(MAY_BE_STORED));
		expect(document.body.textContent).toContain(i18n.t(answer.localeKey));
		expect(formInput()).toBeNull();
		expect(env.invalidate).toHaveBeenCalled();
		expect(take).toHaveBeenCalledTimes(1);
	});

	it('after a server error the form stays closed when the list cannot be read afterwards', async () => {
		const user = userEvent.setup();
		// Set before the form opens: the dialog's action keeps the reader it was opened with.
		env.invalidate = vi.fn(async () => {
			env.list = {...LIST_OK, error: Object.assign(new Error('unavailable'), {status: 503}), isError: true};
		});
		const view = mount();
		await openTake(user);
		take.mockResolvedValueOnce(MAY_HAVE_STORED[0][1]);
		view.rerender(
			<RecoilRoot>
				<SnapshotPage />
				<PopUp />
			</RecoilRoot>,
		);

		await user.click(yesButton('Take Snapshot'));
		await waitFor(() => expect(document.body.textContent).toContain(MAY_BE_STORED));
		expect(env.invalidate).toHaveBeenCalled();
		expect(formInput()).toBeNull();
	});
});

//---------------------------------------------------------
// Upload
//---------------------------------------------------------
describe('snapshot upload', () => {
	it('keeps the form with the chosen file after a refusal, and sends the same file again', async () => {
		const user = userEvent.setup();
		mount();
		await openUpload(user);
		upload.mockResolvedValueOnce(result('invalid', 'snapshot.upload.rejected', 400, 'The request was rejected as invalid.', {rawDetail: 'schema_version is not supported'}));

		await user.click(yesButton('Upload'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain('schema_version is not supported');
		expect(formDialog()!.textContent).toContain('gw-backup.json');

		await dismissError(user);
		upload.mockResolvedValueOnce(result('confirmed', 'snapshot.upload.ok', 201, 'Operation completed successfully.', {data: {...ROW}}));
		await user.click(yesButton('Upload'));
		await screen.findByText('Snapshot uploaded.');
		expect(upload).toHaveBeenCalledTimes(2);
		expect(upload.mock.calls[1][1]).toBe(FILE);
	});

	it('after a server error the form closes, the list is read again, and it says a snapshot may have been stored', async () => {
		const user = userEvent.setup();
		mount();
		await openUpload(user);
		upload.mockResolvedValueOnce(result('failed', 'snapshot.upload.failed', 500, FAILED));

		await user.click(yesButton('Upload'));
		await waitFor(() => expect(document.body.textContent).toContain(MAY_BE_STORED));
		expect(formInput()).toBeNull();
		expect(env.invalidate).toHaveBeenCalled();
	});
});

//---------------------------------------------------------
// Schedule
//---------------------------------------------------------
describe('snapshot schedule', () => {
	it.each([
		['refused as invalid (400)', result('invalid', 'snapshot.schedule.rejected', 400, 'The request was rejected as invalid.')],
		['a server error (500)', result('failed', 'snapshot.schedule.failed', 500, FAILED)],
		['no answer', result('unknown', 'snapshot.schedule.outcome_unknown', undefined, UNKNOWN)],
	])('keeps the form after %s and reads the schedule again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await user.click(screen.getByRole('button', {name: 'Schedule'}));
		await waitFor(() => expect(formDialog()).not.toBeNull());
		const interval = within(formDialog()!).getByLabelText(/^Interval \(hours\)/) as HTMLInputElement;
		await user.clear(interval);
		await user.type(interval, '12');
		await waitFor(() => expect(yesButton('Save')).toHaveProperty('disabled', false));
		saveSchedule.mockResolvedValueOnce(answer);

		await user.click(yesButton('Save'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(i18n.t(answer.localeKey));
		expect((within(formDialog()!).getByLabelText(/^Interval \(hours\)/) as HTMLInputElement).value).toBe('12');
		expect(env.invalidate).toHaveBeenCalled();
	});
});

//---------------------------------------------------------
// Pre-upgrade snapshot (a confirmation, no input)
//---------------------------------------------------------
describe('pre-upgrade snapshot', () => {
	it('a refused take shows the server detail and the wait it named', async () => {
		const user = userEvent.setup();
		mount();
		await user.click(screen.getByRole('button', {name: 'Pre-Upgrade Snapshot'}));
		await waitFor(() => expect(formDialog()).not.toBeNull());
		take.mockResolvedValueOnce(result('invalid', 'snapshot.take.conflict', 409, 'The request conflicts with an existing item.', {rawDetail: 'another snapshot operation is in progress', retryAfterSeconds: 5}));

		await user.click(yesButton('Take & Pin'));
		await waitFor(() => expect(document.body.textContent).toContain('another snapshot operation is in progress'));
		expect(document.body.textContent).toContain('Try again in 5 s.');
		expect(document.body.textContent).not.toContain(MAY_BE_STORED);
		expect(patch).not.toHaveBeenCalled();
	});

	it('pin: a take answered unavailable (503) shows the wait and does not say a snapshot may have been stored', async () => {
		const user = userEvent.setup();
		mount();
		await user.click(screen.getByRole('button', {name: 'Pre-Upgrade Snapshot'}));
		await waitFor(() => expect(formDialog()).not.toBeNull());
		take.mockResolvedValueOnce(result('unavailable', 'snapshot.take.unavailable', 503, 'The service is temporarily unavailable. Please try again later.', {retryable: true, retryAfterSeconds: 5}));

		await user.click(yesButton('Take & Pin'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain('Try again in 5 s.');
		expect(document.body.textContent).not.toContain(MAY_BE_STORED);
		expect(document.body.textContent).not.toContain(NOT_PINNED);
		expect(patch).not.toHaveBeenCalled();
	});

	it.each(MAY_HAVE_STORED)('after %s it says a snapshot may have been stored and is not pinned, and reads the list again', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await user.click(screen.getByRole('button', {name: 'Pre-Upgrade Snapshot'}));
		await waitFor(() => expect(formDialog()).not.toBeNull());
		take.mockResolvedValueOnce(answer);

		await user.click(yesButton('Take & Pin'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		const text = errorDialog()!.textContent ?? '';
		expect(text).toContain(i18n.t(answer.localeKey));
		expect(text).toContain(`${MAY_BE_STORED} ${NOT_PINNED}`);
		expect(env.invalidate).toHaveBeenCalled();
		expect(take).toHaveBeenCalledTimes(1);
		expect(patch).not.toHaveBeenCalled();
	});

	it('a snapshot taken but not pinned is reported as such, with the pin error detail', async () => {
		const user = userEvent.setup();
		mount();
		await user.click(screen.getByRole('button', {name: 'Pre-Upgrade Snapshot'}));
		await waitFor(() => expect(formDialog()).not.toBeNull());
		take.mockResolvedValueOnce(result('confirmed', 'snapshot.take.ok', 201, 'Operation completed successfully.', {data: {id: 'snap-9', name: 'pre-upgrade-v1', gateway_version: 'v2'}}));
		patch.mockResolvedValueOnce(result('failed', 'snapshot.patch.failed', 500, FAILED, {rawDetail: 'snapshot store busy'}));

		await user.click(yesButton('Take & Pin'));
		await waitFor(() => expect(document.body.textContent).toContain('was created but pinning failed'));
		expect(document.body.textContent).toContain('snapshot store busy');
		expect(env.invalidate).toHaveBeenCalled();
	});
});

//---------------------------------------------------------
// Typed delete
//---------------------------------------------------------
describe('snapshot typed delete', () => {
	it('pin: a confirmed delete closes with the success text and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openDelete(user);
		remove.mockResolvedValueOnce(result('confirmed', 'snapshot.delete.ok', 200, 'Operation completed successfully.'));

		await user.click(yesButton('Delete'));
		await screen.findByText('Snapshot "before-upgrade" deleted.');
		expect(remove).toHaveBeenCalledExactlyOnceWith('snap-1');
		expect(env.invalidate).toHaveBeenCalled();
	});

	it.each([
		['a conflict (409)', result('invalid', 'snapshot.delete.conflict', 409, 'The request conflicts with an existing item.', {rawDetail: 'snapshot is pinned'})],
	])('keeps the typed confirmation after %s, with the error over it', async (_name, answer) => {
		const user = userEvent.setup();
		mount();
		await openDelete(user);
		remove.mockResolvedValueOnce(answer);

		await user.click(yesButton('Delete'));
		await waitFor(() => expect(errorDialog()).not.toBeNull());
		expect(errorDialog()!.textContent).toContain(answer.rawDetail);
		expect(formInput()?.value).toBe(ROW.name);
	});

	it('a snapshot that is gone (404) closes the form and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openDelete(user);
		remove.mockResolvedValueOnce(result('failed', 'snapshot.delete.failed', 404, FAILED, {rawDetail: 'snapshot not found'}));

		await user.click(yesButton('Delete'));
		await waitFor(() => expect(document.body.textContent).toContain('snapshot not found'));
		expect(formInput()).toBeNull();
		expect(env.invalidate).toHaveBeenCalled();
	});

	it('a snapshot not found by the management backend (404) closes the form and reads the list again', async () => {
		const user = userEvent.setup();
		mount();
		await openDelete(user);
		remove.mockResolvedValueOnce(result('failed', 'snapshot.delete.failed', 404, FAILED, {rawDetail: 'snapshot not found', origin: 'oam'}));

		await user.click(yesButton('Delete'));
		await waitFor(() => expect(document.body.textContent).toContain('snapshot not found'));
		await waitFor(() => expect(formInput()).toBeNull());
		expect(env.invalidate).toHaveBeenCalled();
	});

	it('a delete with no answer closes the form, reads the list again and says the outcome is not known', async () => {
		const user = userEvent.setup();
		mount();
		await openDelete(user);
		remove.mockResolvedValueOnce(result('unknown', 'snapshot.delete.outcome_unknown', undefined, UNKNOWN));

		await user.click(yesButton('Delete'));
		await waitFor(() => expect(document.body.textContent).toContain(UNKNOWN));
		expect(formInput()).toBeNull();
		expect(env.invalidate).toHaveBeenCalled();
	});
});
