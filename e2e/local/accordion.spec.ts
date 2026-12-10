import {test, expect} from '../fixtures';

test.beforeEach(async ({context, page}) => {
	// An accidental real backend request must fail locally, never reach a host.
	await context.route('**/*', route => new URL(route.request().url()).origin === 'http://127.0.0.1:4179'
		? route.continue() : route.abort('blockedbyclient'));
	await page.goto('/e2e/local/accordion/');
});

// A section hint opens above its header, over the header of the section
// before it. The hint must not take the click meant for that header.
test('a section header stays clickable while the next section\'s hint is shown over it', async ({page}) => {
	const first = page.getByRole('button', {name: 'First section', exact: true});
	const second = page.getByRole('button', {name: 'Second section', exact: true});

	await second.hover();
	await expect(page.getByRole('tooltip')).toHaveText(/Hint of the second section/);

	await first.click({timeout: 3000});
	await expect(first).toHaveAttribute('aria-expanded', 'true');
	await expect(second).toHaveAttribute('aria-expanded', 'false');
});

test('a section header reached by Tab shows its hint and is named by its title', async ({page}) => {
	await page.keyboard.press('Tab');
	const first = page.getByRole('button', {name: 'First section', exact: true});
	await expect(first).toBeFocused();
	await expect(page.getByRole('tooltip')).toHaveText(/Hint of the first section/);
	await expect(first).toHaveAccessibleDescription(/Hint of the first section/);
});
