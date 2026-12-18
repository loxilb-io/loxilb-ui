import {afterEach} from 'vitest';
import {is_open_popup_atom, menu_states_atom} from './src/atoms';

// jsdom implements no layout engine and therefore no ResizeObserver, but
// several shared components (ScrollableBox, and anything measuring itself)
// construct one in a mount effect and throw without it. A no-op observer is
// the honest stand-in: with no layout there is nothing to report, and a test
// that needs real measurements belongs in Playwright.
if (typeof globalThis.ResizeObserver === 'undefined') {
	globalThis.ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	} as unknown as typeof ResizeObserver;
}

// The dialog and side-menu state are module stores, shared by every test of a
// file. Put them back to their defaults after each test, so that a dialog one
// test left open does not appear in the next. Vitest runs afterEach hooks in
// reverse order of registration, so this runs after a test file's own cleanup.
afterEach(() => {
	is_open_popup_atom.reset();
	menu_states_atom.reset();
});
