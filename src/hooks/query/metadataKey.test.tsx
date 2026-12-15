//---------------------------------------------------------
// Form metadata (/meta): read per instance, and read again on every page load
//
// Every form takes its fields and their rules from the gateway's /meta. Two
// instances can answer it differently: a gateway and a plain loxilb build
// their /meta from different API documents, and two gateway versions differ
// too. So the read belongs to its instance. It is also held for the whole
// page load without a refetch, so it must not come back from browser storage:
// a restored schema would never be read again, and a gateway upgraded since
// would keep showing the old form.
//
// The real metadata hook, the real query helper and the real connector run
// against a real QueryClient; only fetch is stubbed. The storage is an
// in-memory persister driven the way App.tsx drives the real one (same
// predicate, buster and age).
//---------------------------------------------------------
import {QueryClient, QueryClientProvider, dehydrate} from '@tanstack/react-query';
import {persistQueryClientRestore, persistQueryClientSave, type PersistedClient, type Persister} from '@tanstack/react-query-persist-client';
import {cleanup, renderHook, waitFor} from '@testing-library/react';
import {ReactNode} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi, type Mock} from 'vitest';
import {PERSIST_BUSTER, shouldPersistQuery} from 'queryClientSingleton';
import type {IInstance} from 'types/oam';
import {MAX_DURATION_MS} from './common';
import {useMetadata} from './queryHooks';

//---------------------------------------------------------
// Fixtures
//---------------------------------------------------------
const GATEWAY = {id: 1, name: 'gw'} as unknown as IInstance;
const LOXILB = {id: 2, name: 'lb'} as unknown as IInstance;
const ENDPOINT = '/config/loadbalancer';

// The gateway's rule form carries L7 routing fields that plain loxilb does not.
const GATEWAY_FIELDS = {name: {type: 'string', required: true}, path_prefix: {type: 'string', required: false}};
const LOXILB_FIELDS = {name: {type: 'string', required: true}};
const META: Record<string, unknown> = {
	'/loxilbs/1/netlox/v1/meta': {[ENDPOINT]: {fields: GATEWAY_FIELDS}},
	'/loxilbs/2/netlox/v1/meta': {[ENDPOINT]: {fields: LOXILB_FIELDS}},
};

function answer(url: string): Response {
	const path = new URL(url, 'http://ui.test').pathname.replace(/^.*(\/loxilbs\/)/, '$1');
	const body = META[path];
	return new Response(JSON.stringify(body ?? {}), {status: body ? 200 : 500, statusText: 'x', headers: {'Content-Type': 'application/json', 'X-Loxi-Error-Origin': 'gateway'}});
}
const metaReads = () => (global.fetch as Mock).mock.calls.map(([url]) => new URL(String(url), 'http://ui.test').pathname.replace(/^.*(\/loxilbs\/)/, '$1'));

/** Browser storage as the persister sees it: what was written last, JSON round-tripped. */
function memoryPersister() {
	let stored: PersistedClient | undefined;
	const persister: Persister = {
		persistClient: async client => {
			stored = JSON.parse(JSON.stringify(client));
		},
		restoreClient: async () => stored,
		removeClient: async () => {
			stored = undefined;
		},
	};
	return {persister, storedKeys: () => (stored?.clientState.queries ?? []).map(query => query.queryKey)};
}

// The same options App.tsx passes to the real persister.
const restore = (queryClient: QueryClient, persister: Persister) => persistQueryClientRestore({queryClient, persister, maxAge: MAX_DURATION_MS, buster: PERSIST_BUSTER});
const save = (queryClient: QueryClient, persister: Persister) => persistQueryClientSave({queryClient, persister, buster: PERSIST_BUSTER, dehydrateOptions: {shouldDehydrateQuery: shouldPersistQuery}});

//---------------------------------------------------------
// Harness
//---------------------------------------------------------
const newClient = () => new QueryClient({defaultOptions: {queries: {retry: false}}});
function mountIn(client: QueryClient, instance: IInstance) {
	const wrapper = ({children}: {children: ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
	return renderHook(() => useMetadata(instance, ENDPOINT), {wrapper});
}

let clients: QueryClient[] = [];
const track = (client: QueryClient) => {
	clients.push(client);
	return client;
};

beforeEach(() => {
	vi.stubGlobal('fetch', vi.fn(async (url: string) => answer(url)));
	localStorage.clear();
	clients = [];
});
afterEach(() => {
	cleanup();
	clients.forEach(client => client.clear());
	vi.unstubAllGlobals();
});

//---------------------------------------------------------
// Per instance
//---------------------------------------------------------
describe('form metadata of two instances in one session', () => {
	it('gives each instance the fields its own /meta lists', async () => {
		const client = track(newClient());
		const gateway = mountIn(client, GATEWAY);
		await waitFor(() => expect(gateway.result.current.param_fields).toEqual(GATEWAY_FIELDS));

		const loxilb = mountIn(client, LOXILB);
		await waitFor(() => expect(loxilb.result.current.param_fields).toEqual(LOXILB_FIELDS));
		expect(gateway.result.current.param_fields).toEqual(GATEWAY_FIELDS);
		expect(metaReads()).toEqual(['/loxilbs/1/netlox/v1/meta', '/loxilbs/2/netlox/v1/meta']);
	});
});

//---------------------------------------------------------
// Browser storage
//---------------------------------------------------------
describe('form metadata and browser storage', () => {
	it('does not write back a form schema restored from browser storage', async () => {
		// What a browser holds from an earlier build: the schema under the key
		// that build used, and an ordinary configuration read beside it.
		const earlier = newClient();
		earlier.setQueryData(['metadata'], {[ENDPOINT]: {fields: GATEWAY_FIELDS}});
		earlier.setQueryData(['lb_data', '1'], []);
		const {persister, storedKeys} = memoryPersister();
		await persister.persistClient({timestamp: Date.now(), buster: PERSIST_BUSTER, clientState: dehydrate(earlier)});
		earlier.clear();

		const client = track(newClient());
		await restore(client, persister);
		expect(client.getQueryData(['metadata'])).toBeDefined();

		await save(client, persister);
		expect(storedKeys()).toContainEqual(['lb_data', '1']);
		expect(storedKeys().filter(key => key[0] === 'metadata')).toEqual([]);
	});

	it('reads /meta again on the next page load', async () => {
		const {persister} = memoryPersister();
		const first = track(newClient());
		const before = mountIn(first, GATEWAY);
		await waitFor(() => expect(before.result.current.param_fields).toEqual(GATEWAY_FIELDS));
		await save(first, persister);
		before.unmount();

		// The next page load: a new client, filled from storage before anything renders.
		const next = track(newClient());
		await restore(next, persister);
		const after = mountIn(next, GATEWAY);

		await waitFor(() => expect(metaReads()).toEqual(['/loxilbs/1/netlox/v1/meta', '/loxilbs/1/netlox/v1/meta']));
		await waitFor(() => expect(after.result.current.param_fields).toEqual(GATEWAY_FIELDS));
	});
});
