//---------------------------------------------------------
// The compact grid speaks the operator language
// (npm test src/components/table/SimpleTable.test.tsx)
//---------------------------------------------------------
import i18n from 'locales/i18n';
import {act, cleanup, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it} from 'vitest';
import {SimpleTable} from './SimpleTable';

const COLUMNS = [{field: 'name', headerName: 'Name'}];

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
});

describe('compact grid headers', () => {
	it('are written as English keys and shown in Korean', async () => {
		await i18n.changeLanguage('ko');
		render(<SimpleTable columns={COLUMNS} rows={[{id: 1, name: 'alpha'}]} />);
		expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toContain('이름');
	});
});

describe("the compact grid's own text", () => {
	it('says there are no rows in Korean and in Japanese', async () => {
		await i18n.changeLanguage('ko');
		render(<SimpleTable columns={COLUMNS} rows={[]} />);
		expect(screen.getByText('행이 없습니다.')).toBeTruthy();
		cleanup();
		await i18n.changeLanguage('ja');
		render(<SimpleTable columns={COLUMNS} rows={[]} />);
		expect(screen.getByText('行がありません。')).toBeTruthy();
	});

	it('follows a language change without being mounted again', async () => {
		render(<SimpleTable columns={COLUMNS} rows={[]} />);
		expect(screen.getByText('No rows')).toBeTruthy();
		await act(async () => {
			await i18n.changeLanguage('ko');
		});
		expect(screen.getByText('행이 없습니다.')).toBeTruthy();
	});
});
