//---------------------------------------------------------
// HA state: each instance reads its own, on the instance list and on the
// instance's own pages alike
//
// The instance list shows every instance with its HA state, and the HA card
// and page show the state of the instance they are opened for. Both read the
// same thing, so they share the read of an instance. An instance name may be
// a number (the management server accepts "3"), so the read must be told
// apart by the instance's id, never by its name: otherwise an instance named
// "3" and the instance whose id is 3 are given one state.
//
// The state changes: a MASTER that becomes BACKUP must show as BACKUP on the
// instance list after the next read, with the same number of instances.
//
// The real hooks, the real query helper and the real connectors run against
// a real QueryClient; only fetch is stubbed.
//---------------------------------------------------------
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, cleanup, renderHook, waitFor} from '@testing-library/react';
import {ReactNode} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi, type Mock} from 'vitest';
import type {IInstance} from 'types/oam';
import {useInstanceWithHA} from './oamHooks';
import {useHAState} from './queryHooks';

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const ID_3 = {id: 3, name: 'edge-a'} as unknown as IInstance;
const NAMED_3 = {id: 7, name: '3'} as unknown as IInstance;

const STATE_AT_START: Record<string, unknown> = {
	'/loxilbs/3/netlox/v1/config/cistate/all': {Attr: [{instance: 'default', state: 'MASTER', vip: '192.0.2.3'}]},
	'/loxilbs/7/netlox/v1/config/cistate/all': {Attr: [{instance: 'default', state: 'BACKUP', vip: '192.0.2.7'}]},
};
let state: Record<string, unknown>;

function answer(url: string): Response {
	const path = new URL(url, 'http://ui.test').pathname;
	const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {status, statusText: 'x', headers: {'Content-Type': 'application/json'}});
	if (path.endsWith('/loxilbs')) return json(200, [ID_3, NAMED_3]);
	const key = path.replace(/^.*(\/loxilbs\/)/, '$1');
	return state[key] ? json(200, state[key]) : json(500, {});
}
const stateReads = () =>
	(global.fetch as Mock).mock.calls
		.map(([url]) => new URL(String(url), 'http://ui.test').pathname)
		.filter(path => path.endsWith('/config/cistate/all'))
		.map(path => path.replace(/^.*(\/loxilbs\/)/, '$1'))
		.sort();

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
let client: QueryClient;
const wrapper = ({children}: {children: ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

/** The instance list: each instance with the state shown beside it. */
const listed = (set: ReturnType<typeof useInstanceWithHA>['instance_set']) => Object.fromEntries(set.map(({instance, ha}) => [instance.id, ha?.state ?? null]));

beforeEach(() => {
	client = new QueryClient({defaultOptions: {queries: {retry: false}}});
	state = {...STATE_AT_START};
	vi.stubGlobal('fetch', vi.fn(async (url: string) => answer(url)));
	localStorage.clear();
});
afterEach(() => {
	cleanup();
	client.clear();
	vi.unstubAllGlobals();
});

describe('HA state of an instance named "3" and the instance whose id is 3', () => {
	it('the instance list shows each its own state after the HA page of id 3 has read', async () => {
		const page = renderHook(() => useHAState(ID_3), {wrapper});
		await waitFor(() => expect(page.result.current.data?.[0]?.state).toBe('MASTER'));

		const list = renderHook(() => useInstanceWithHA(), {wrapper});
		await waitFor(() => expect(listed(list.result.current.instance_set)).toEqual({3: 'MASTER', 7: 'BACKUP'}));
		expect(page.result.current.data?.[0]?.state).toBe('MASTER');
		expect(stateReads()).toContain('/loxilbs/7/netlox/v1/config/cistate/all');
	});

	it('the HA page of id 3 shows its own state after the instance list has read', async () => {
		const list = renderHook(() => useInstanceWithHA(), {wrapper});
		await waitFor(() => expect(listed(list.result.current.instance_set)).toEqual({3: 'MASTER', 7: 'BACKUP'}));

		const page = renderHook(() => useHAState(ID_3), {wrapper});
		await waitFor(() => expect(page.result.current.data?.[0]?.state).toBe('MASTER'));
		expect(listed(list.result.current.instance_set)).toEqual({3: 'MASTER', 7: 'BACKUP'});
	});
});

describe('HA state that changes between two reads', () => {
	it('the instance list shows a MASTER that became BACKUP', async () => {
		const list = renderHook(() => useInstanceWithHA(), {wrapper});
		await waitFor(() => expect(listed(list.result.current.instance_set)).toEqual({3: 'MASTER', 7: 'BACKUP'}));

		state = {...state, '/loxilbs/3/netlox/v1/config/cistate/all': {Attr: [{instance: 'default', state: 'BACKUP', vip: '192.0.2.3'}]}};
		await act(() => client.refetchQueries({queryKey: ['ha_state']}));

		await waitFor(() => expect(listed(list.result.current.instance_set)).toEqual({3: 'BACKUP', 7: 'BACKUP'}));
	});
});
