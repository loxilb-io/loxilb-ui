//---------------------------------------------------------
// Section ids and names: every AccordionBox header has an id of its own, its
// aria-controls names exactly one region, and that region is labelled by the
// header. The header button is named by its visible title; the section hint
// is its description and shows when the header is reached by keyboard.
//
// Sections are located by their header button, never by a heading role: the
// application theme renders the title as a paragraph.
//---------------------------------------------------------
import {act, cleanup, render, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it} from 'vitest';
import AccordionBox from './AccordionBox';
import SwitchBox from './SwitchBox';

afterEach(cleanup);

/** Every id that occurs more than once under `root`. */
function duplicatedIds(root: ParentNode): string[] {
	const seen = new Map<string, number>();
	root.querySelectorAll('[id]').forEach(node => seen.set(node.id, (seen.get(node.id) ?? 0) + 1));
	return [...seen].filter(([, count]) => count > 1).map(([id]) => id);
}

/** The header of the section titled `title`: the element whose aria-controls names its region. */
function header(title: string): HTMLElement {
	const node = screen.getByText(title).closest('[aria-controls]');
	if (!(node instanceof HTMLElement)) throw new Error(`no header with aria-controls for ${title}`);
	return node;
}

function renderPair() {
	return render(
		<>
			<AccordionBox title="First section" tooltip="Hint of the first section">
				<span>first body</span>
			</AccordionBox>
			<AccordionBox title="Second section">
				<span>second body</span>
			</AccordionBox>
		</>,
	);
}

describe('AccordionBox ids', () => {
	it('gives each header its own id, and each aria-controls names one region labelled by that header', () => {
		const {container} = renderPair();
		const first = header('First section');
		const second = header('Second section');

		expect(first.id).not.toBe('');
		expect(first.id).not.toBe(second.id);
		expect(duplicatedIds(container)).toEqual([]);

		for (const head of [first, second]) {
			const controls = head.getAttribute('aria-controls') ?? '';
			const targets = container.querySelectorAll(`[id="${controls}"]`);
			expect(targets).toHaveLength(1);
			expect(targets[0].getAttribute('role')).toBe('region');
			expect(targets[0].getAttribute('aria-labelledby')).toBe(head.id);
		}
	});

	it('expands one section and leaves the other closed', async () => {
		const user = userEvent.setup();
		renderPair();
		await user.click(header('First section'));

		expect(header('First section').getAttribute('aria-expanded')).toBe('true');
		expect(header('Second section').getAttribute('aria-expanded')).toBe('false');
	});
});

describe('AccordionBox header name and hint', () => {
	it('names the header button by its visible title, not by the hint', () => {
		renderPair();
		expect(screen.getByRole('button', {name: 'First section'})).toBe(header('First section'));
		expect(screen.queryByRole('button', {name: 'Hint of the first section'})).toBeNull();
	});

	it('shows the hint when the header is reached by Tab', async () => {
		const user = userEvent.setup();
		renderPair();
		await user.tab();

		expect(document.activeElement).toBe(header('First section'));
		const tip = await screen.findByRole('tooltip');
		expect(tip.textContent).toBe('Hint of the first section');
		// The open hint describes the focused header.
		expect(header('First section').getAttribute('aria-describedby')).toBe(tip.id);
		await act(async () => {
			await user.tab();
		});
	});
});

describe('SwitchBox ids', () => {
	it('puts no duplicated id into the document when rendered twice', () => {
		const {container} = render(
			<>
				<SwitchBox label="One" value onChange={() => undefined} />
				<SwitchBox label="Two" value={false} onChange={() => undefined} />
			</>,
		);
		expect(duplicatedIds(container)).toEqual([]);
	});
});
