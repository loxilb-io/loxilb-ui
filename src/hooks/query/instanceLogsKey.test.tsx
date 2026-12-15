//---------------------------------------------------------
// Instance logs: a read belongs to the instance, not to its name
//
// The log page reads an instance's log by the instance's id, and holds the
// answer until the operator refreshes. A name is not an identity over time:
// an instance can be removed and another one registered under the same
// name, or renamed. Kept under the name, the new instance's page showed the
// log of the instance that had that name before, and read nothing.
//
// The real hook and connector run against a real QueryClient; only fetch is
// stubbed.
//---------------------------------------------------------
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cleanup, renderHook, waitFor} from '@testing-library/react';
import {ReactNode} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi, type Mock} from 'vitest';
import type {IInstance} from 'types/oam';
import {useInstanceLogs} from './instanceHook';

const REMOVED = {id: 1, name: 'edge'} as unknown as IInstance;
const REGISTERED = {id: 2, name: 'edge'} as unknown as IInstance;
// The options the log page starts with.
const OPTIONS = {level: undefined, keyword: undefined, cursor: undefined, file: undefined, enableAutoRefresh: false};

const COUNT: Record<string, number> = {'/loxilbs/1/netlox/v1/logs': 11, '/loxilbs/2/netlox/v1/logs': 22};

function answer(url: string): Response {
	const path = new URL(url, 'http://ui.test').pathname.replace(/^.*(\/loxilbs\/)/, '$1');
	const count = COUNT[path];
	return new Response(JSON.stringify(count ? {logs: [], log_count: count, has_more: false} : {}), {status: count ? 200 : 500, statusText: 'x', headers: {'Content-Type': 'application/json', 'X-Loxi-Error-Origin': 'gateway'}});
}
const logReads = () => (global.fetch as Mock).mock.calls.map(([url]) => new URL(String(url), 'http://ui.test').pathname.replace(/^.*(\/loxilbs\/)/, '$1'));

let client: QueryClient;
const wrapper = ({children}: {children: ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
	client = new QueryClient({defaultOptions: {queries: {retry: false}}});
	vi.stubGlobal('fetch', vi.fn(async (url: string) => answer(url)));
	localStorage.clear();
});
afterEach(() => {
	cleanup();
	client.clear();
	vi.unstubAllGlobals();
});

describe('the log of an instance registered under a name another instance had', () => {
	it('is read from the new instance, not taken from the one that had the name', async () => {
		const before = renderHook(() => useInstanceLogs(REMOVED, OPTIONS), {wrapper});
		await waitFor(() => expect(before.result.current.data?.count).toBe(11));
		before.unmount();

		const after = renderHook(() => useInstanceLogs(REGISTERED, OPTIONS), {wrapper});
		await waitFor(() => expect(after.result.current.data?.count).toBe(22));
		expect(logReads()).toEqual(['/loxilbs/1/netlox/v1/logs', '/loxilbs/2/netlox/v1/logs']);
	});
});
