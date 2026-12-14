//---------------------------------------------------------
// BGP neighbor delete: the request the gateway receives.
//
// The gateway's specification lists the remote AS as an optional query
// parameter of this delete, and states that its handler reads it although
// the deletion ignores the value, so omitting it is unsafe in this version.
// The delete therefore names the neighbor's remote AS.
//---------------------------------------------------------
import {afterEach, beforeEach, expect, it, vi, type Mock} from 'vitest';
import {IInstance} from 'types/oam';
import {request_delete_bgp_neighbor} from './bgp';

const INST = {id: 1, name: 'gw-1'} as IInstance;

beforeEach(() => {
	vi.stubGlobal('fetch', vi.fn());
	localStorage.clear();
	(global.fetch as Mock).mockResolvedValue(new Response(JSON.stringify({result: 'Success'}), {status: 200, headers: {'Content-Type': 'application/json', 'X-Loxi-Error-Origin': 'gateway'}}));
});
afterEach(() => {
	vi.unstubAllGlobals();
});

/** The URL of the one request sent. */
function sentUrl(): URL {
	expect(global.fetch).toHaveBeenCalledTimes(1);
	const [url, init] = (global.fetch as Mock).mock.calls[0];
	expect(init?.method).toBe('DELETE');
	return new URL(String(url), 'http://localhost');
}

it('sends the remote AS of the neighbor as a query parameter', async () => {
	const call = request_delete_bgp_neighbor as unknown as (inst: IInstance, ip: string, remoteAs: number) => Promise<unknown>;
	await call(INST, '192.0.2.7', 65001);

	const url = sentUrl();
	expect(url.pathname.endsWith('/config/bgp/neigh/192.0.2.7')).toBe(true);
	expect(url.searchParams.get('remoteAs')).toBe('65001');
});

it('pin: puts the neighbor address in the path', async () => {
	const call = request_delete_bgp_neighbor as unknown as (inst: IInstance, ip: string, remoteAs: number) => Promise<unknown>;
	await call(INST, '192.0.2.7', 65001);

	expect(sentUrl().pathname.endsWith('/config/bgp/neigh/192.0.2.7')).toBe(true);
});
