//---------------------------------------------------------
// Log paging starts again for another instance
//
// The log card and the log page stay mounted while the instance they show
// changes (the instance comes from the address). Paging is per instance: the
// lines loaded so far, the cursor of the next older page and how much of the
// file was scanned all describe the instance they were read from. Carried over,
// the next instance was read with the first one's cursor and its lines were
// added below the first one's. The archive file chosen on one instance is a
// file of that instance: carried over, the next instance was asked for it.
// Keyword, level, time range and live tail are the operator's choices and stay.
//
// The real hook, query hook and connector run against a real QueryClient; only
// fetch is stubbed.
//---------------------------------------------------------
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, cleanup, renderHook, waitFor} from '@testing-library/react';
import {ReactNode} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi, type Mock} from 'vitest';
import type {IInstance} from 'types/oam';
import {useInstanceLogPaging} from './useInstanceLogPaging';

const EDGE_A = {id: 1, name: 'edge-a'} as unknown as IInstance;
const EDGE_B = {id: 2, name: 'edge-b'} as unknown as IInstance;

/** Each instance's log, by the cursor asked for ('' = the newest page) or by the archive file ('file:<name>'). */
const PAGES: Record<string, Record<string, unknown>> = {
	'/loxilbs/1/netlox/v1/logs': {
		'': {logs: ['INFO: 2026/12/15 10:00:02 edge-a newer'], next_cursor: 'a-older', has_more: true, total_size: 1000, scanned_bytes: 100},
		'a-older': {logs: ['INFO: 2026/12/15 10:00:01 edge-a older'], has_more: false, total_size: 1000, scanned_bytes: 50},
		'file:loxilb.log.1': {logs: ['INFO: 2026/12/14 23:59:59 edge-a archived'], has_more: false, total_size: 2000, scanned_bytes: 200},
	},
	'/loxilbs/2/netlox/v1/logs': {
		'': {logs: ['INFO: 2026/12/15 10:00:03 edge-b newer'], has_more: false, total_size: 500, scanned_bytes: 30},
		'a-older': {logs: ['INFO: 2026/12/15 09:00:00 edge-b read at the cursor of edge-a'], has_more: false, total_size: 500, scanned_bytes: 70},
	},
};

function answer(url: string): Response {
	const at = new URL(url, 'http://ui.test');
	const path = at.pathname.replace(/^.*(\/loxilbs\/)/, '$1');
	const file = at.searchParams.get('file');
	const page = PAGES[path]?.[file ? `file:${file}` : at.searchParams.get('cursor') ?? ''];
	return new Response(JSON.stringify(page ?? {}), {status: page ? 200 : 500, statusText: 'x', headers: {'Content-Type': 'application/json', 'X-Loxi-Error-Origin': 'gateway'}});
}
/** Every log read, as "<path>" with "?cursor=<cursor>" and "?file=<file>" when sent. */
const logReads = () =>
	(global.fetch as Mock).mock.calls.map(([url]) => {
		const at = new URL(String(url), 'http://ui.test');
		const cursor = at.searchParams.get('cursor');
		const file = at.searchParams.get('file');
		return at.pathname.replace(/^.*(\/loxilbs\/)/, '$1') + (cursor ? `?cursor=${cursor}` : '') + (file ? `?file=${file}` : '');
	});

let client: QueryClient;
const wrapper = ({children}: {children: ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const messages = (logs: {message: string}[]) => logs.map(log => log.message).sort();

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

describe('log paging when the instance changes', () => {
	it('reads the next instance from its newest page, with none of the first one’s lines or scan', async () => {
		const paging = renderHook(({inst}) => useInstanceLogPaging(inst), {wrapper, initialProps: {inst: EDGE_A}});
		await waitFor(() => expect(messages(paging.result.current.logs)).toEqual(['edge-a newer']));
		expect(paging.result.current.hasMore).toBe(true);

		act(() => paging.result.current.handleLoadMore());
		await waitFor(() => expect(messages(paging.result.current.logs)).toEqual(['edge-a newer', 'edge-a older']));
		expect(paging.result.current.scannedBytes).toBe(150);

		paging.rerender({inst: EDGE_B});
		await waitFor(() => expect(logReads().filter(read => read.startsWith('/loxilbs/2/'))).not.toEqual([]));
		await waitFor(() => expect(messages(paging.result.current.logs)).toEqual(['edge-b newer']));
		expect(logReads().filter(read => read.startsWith('/loxilbs/2/'))).toEqual(['/loxilbs/2/netlox/v1/logs']);
		expect(paging.result.current.loadedCount).toBe(1);
		expect(paging.result.current.scannedBytes).toBe(30);
		expect(paging.result.current.totalSize).toBe(500);
		expect(paging.result.current.hasMore).toBe(false);
	});

	it('reads the next instance from its live log, not from the archive chosen on the first one', async () => {
		const paging = renderHook(({inst}) => useInstanceLogPaging(inst), {wrapper, initialProps: {inst: EDGE_A}});
		await waitFor(() => expect(messages(paging.result.current.logs)).toEqual(['edge-a newer']));

		act(() => paging.result.current.selectFile('loxilb.log.1'));
		await waitFor(() => expect(messages(paging.result.current.logs)).toEqual(['edge-a archived']));
		expect(paging.result.current.selectedFile).toBe('loxilb.log.1');

		paging.rerender({inst: EDGE_B});
		await waitFor(() => expect(logReads().filter(read => read.startsWith('/loxilbs/2/'))).not.toEqual([]));
		expect(logReads().filter(read => read.startsWith('/loxilbs/2/'))).toEqual(['/loxilbs/2/netlox/v1/logs']);
		expect(paging.result.current.selectedFile).toBe('');
		await waitFor(() => expect(messages(paging.result.current.logs)).toEqual(['edge-b newer']));
	});
});
