import type {Locator, Page} from '@playwright/test';
import {test, expect} from '../fixtures';

interface Item {i: string; x: number; y: number; w: number; h: number}

const url = (flavor?: string) => `/e2e/local/dashboard/${flavor ? `?flavor=${flavor}` : ''}`;
const storageKey = (flavor: string) => `dashboard_layout_v3:${flavor}`;
const grid = (page: Page) => page.locator('.react-grid-layout');
// Grid items stand in the order the page lists its cards.
const haCard = (page: Page) => page.locator('.react-grid-item').nth(1);
const logCard = (page: Page) => page.locator('.react-grid-item').nth(8);

test.beforeEach(async ({context}) => {
	// An accidental real backend request must fail locally, never reach a host.
	await context.route('**/*', route => new URL(route.request().url()).origin === 'http://127.0.0.1:4179'
		? route.continue() : route.abort('blockedbyclient'));
});

/** Pixels from one column to the next: 12 columns, margin and container padding 10. */
async function columnStep(page: Page): Promise<number> {
	return ((await grid(page).boundingBox())!.width - 10 * 11 - 10 * 2) / 12 + 10;
}

/** Waits until the card stands at the cell: cards move with a transition. */
async function expectAtCell(page: Page, card: Locator, x: number, y: number) {
	await expect.poll(async () => {
		const g = (await grid(page).boundingBox())!;
		const c = (await card.boundingBox())!;
		const step = await columnStep(page);
		return Math.max(Math.abs(c.x - g.x - (x * step + 10)), Math.abs(c.y - g.y - (y * 310 + 10)));
	}).toBeLessThanOrEqual(2);
}

const storedLayout = (page: Page, flavor: string): Promise<Item[]> => page.evaluate(
	key => (JSON.parse(localStorage.getItem(key) ?? '[]') as Item[]).map(({i, x, y, w, h}) => ({i, x, y, w, h})),
	storageKey(flavor),
);

/** Saves the flavor's default layout with the HA card moved to row `y`. */
async function saveWithHaAtRow(page: Page, flavor: string, y: number): Promise<Item[]> {
	await page.goto(url(flavor));
	await page.getByRole('button', {name: 'Reset Layout'}).click();
	const layout = (await storedLayout(page, flavor)).map(item => (item.i === 'ha' ? {...item, y} : item));
	expect(layout.find(item => item.i === 'ha')).toEqual({i: 'ha', x: 8, y, w: 4, h: 2});
	await page.evaluate(([key, value]) => localStorage.setItem(key, value), [storageKey(flavor), JSON.stringify(layout)]);
	return layout;
}

test('the grid fills its container and follows a window resize', async ({page}) => {
	await page.goto(url('loxilb'));
	for (const width of [1280, 1000]) {
		await page.setViewportSize({width, height: 900});
		// The log card spans all 12 columns: the grid's width less its padding.
		await expect.poll(async () => {
			const g = (await grid(page).boundingBox())!.width;
			const card = (await logCard(page).boundingBox())!.width;
			return g > width * 0.9 && g < width && Math.abs(g - 20 - card) <= 1;
		}).toBe(true);
	}
});

test('a card dragged to a free cell is there after a reload', async ({page}) => {
	await saveWithHaAtRow(page, 'loxilb', 7);
	await page.reload();
	const ha = haCard(page);
	await expectAtCell(page, ha, 8, 7);

	await ha.scrollIntoViewIfNeeded();
	const box = (await ha.boundingBox())!;
	const from = {x: box.x + box.width / 2, y: box.y + box.height / 2};
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(from.x - 4 * (await columnStep(page)), from.y, {steps: 10});
	await page.mouse.up();

	await expect.poll(async () => (await storedLayout(page, 'loxilb')).find(item => item.i === 'ha'))
		.toEqual({i: 'ha', x: 4, y: 7, w: 4, h: 2});
	await page.reload();
	await expectAtCell(page, ha, 4, 7);
});

test('the saved gateway layout survives a flavor that resolves after the grid is on screen', async ({page}) => {
	const saved = await saveWithHaAtRow(page, 'inference-gateway', 12);
	await page.goto(url());
	const cards = page.locator('.react-grid-item');
	await expect(cards).toHaveCount(9);

	await page.evaluate(() => window.dispatchEvent(new CustomEvent('fixture:flavor', {detail: 'inference-gateway'})));

	await expect(cards).toHaveCount(14);
	await expectAtCell(page, haCard(page), 8, 12);
	expect(await storedLayout(page, 'inference-gateway')).toEqual(saved);
});
