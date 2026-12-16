//---------------------------------------------------------
// Imports
//---------------------------------------------------------
import {useSyncExternalStore} from 'react';

//---------------------------------------------------------
// Module store
//---------------------------------------------------------
// One value shared by every component that reads it. `set` takes a value or
// an updater and notifies only when the value changes (Object.is), so an
// updater that returns its input causes no re-render. A function value would
// be taken for an updater: store objects, not functions.
type Updater<T> = T | ((prev: T) => T);

export interface Store<T> {
	get: () => T;
	set: (next: Updater<T>) => void;
	subscribe: (listener: () => void) => () => void;
	reset: () => void;
}

export function createStore<T>(initial: T): Store<T> {
	let value = initial;
	const listeners = new Set<() => void>();
	const set = (next: Updater<T>) => {
		const v = typeof next === 'function' ? (next as (prev: T) => T)(value) : next;
		if (Object.is(v, value)) return;
		value = v;
		listeners.forEach(listener => listener());
	};
	return {
		get: () => value,
		set,
		subscribe: listener => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		reset: () => set(initial),
	};
}

export function useStore<T>(store: Store<T>): [T, Store<T>['set']] {
	return [useSyncExternalStore(store.subscribe, store.get), store.set];
}
