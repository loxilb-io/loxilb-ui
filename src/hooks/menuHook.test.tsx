//---------------------------------------------------------
// side menu open state
// (npm test src/hooks/menuHook.test.tsx)
//
// Opening a menu closes the menus beside it, with everything
// open below them, in one update; closing all leaves nothing
// open. Real MENU_LIST names, no mocks.
//---------------------------------------------------------
import {act, cleanup, renderHook} from '@testing-library/react';
import useMenuState from 'hooks/menuHook';
import {afterEach, describe, expect, it} from 'vitest';
import type {ReactNode} from 'react';

function Root({children}: {children: ReactNode}) {
	return (
		<>
			{children}
		</>
	);
}

afterEach(cleanup);

describe('useMenuState', () => {
	it('opening a menu closes its open siblings and the menus open below them', () => {
		const {result} = renderHook(() => useMenuState(), {wrapper: Root});
		act(() => result.current.toggleMenuState(['Traffic', 'LB Rule'], true));
		expect(result.current.getMenuState(['Traffic'])).toBe(true);
		expect(result.current.getMenuState(['Traffic', 'LB Rule'])).toBe(true);

		act(() => result.current.toggleMenuState(['Networks']));
		expect(result.current.getMenuState(['Networks'])).toBe(true);
		expect(result.current.getMenuState(['Traffic'])).toBe(false);
		expect(result.current.getMenuState(['Traffic', 'LB Rule'])).toBe(false);
	});

	it('closeAllMenuState closes every open menu', () => {
		const {result} = renderHook(() => useMenuState(), {wrapper: Root});
		act(() => result.current.toggleMenuState(['AI Gateway', 'API Keys'], true));
		expect(result.current.getMenuState(['AI Gateway'])).toBe(true);
		expect(result.current.getMenuState(['AI Gateway', 'API Keys'])).toBe(true);

		act(() => result.current.closeAllMenuState());
		expect(result.current.menu_state).toEqual({});
		expect(result.current.getMenuState(['AI Gateway'])).toBe(false);
		expect(result.current.getMenuState(['AI Gateway', 'API Keys'])).toBe(false);
	});
});
