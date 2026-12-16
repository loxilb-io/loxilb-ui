//---------------------------------------------------------
// module store
// (npm test src/store.test.ts)
//
// React does not re-render a reader whose value is the same
// object, so a component test cannot see whether the store
// notified; these tests watch the listener itself.
//---------------------------------------------------------
import {createStore} from 'store';
import {describe, expect, it, vi} from 'vitest';

describe('createStore', () => {
	it('notifies only when the value changes', () => {
		const value = {n: 1};
		const store = createStore(value);
		const listener = vi.fn();
		store.subscribe(listener);

		store.set(value);
		store.set(prev => prev);
		expect(listener).not.toHaveBeenCalled();
		expect(store.get()).toBe(value);

		store.set(prev => ({n: prev.n + 1}));
		expect(listener).toHaveBeenCalledTimes(1);
		expect(store.get()).toEqual({n: 2});
	});

	it('reset puts the initial value back', () => {
		const initial = {n: 1};
		const store = createStore(initial);
		store.set({n: 5});
		store.reset();
		expect(store.get()).toBe(initial);
	});

	it('an unsubscribed listener is not called', () => {
		const store = createStore(0);
		const listener = vi.fn();
		const unsubscribe = store.subscribe(listener);
		unsubscribe();
		store.set(1);
		expect(listener).not.toHaveBeenCalled();
		expect(store.get()).toBe(1);
	});
});
