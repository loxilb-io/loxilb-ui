//---------------------------------------------------------
// The dataplane sync code of a list, as text
// (npx vitest run src/components/element/CustomGridCell.sync.test.tsx)
//
// The gateway's spec names the codes of an address: 0 no error, 1 create
// failed, 2 remove failed, 3 change failed, 4 unknown error, 5 in progress.
// 5 is not a failure, so it is not red. A code the spec does not name keeps
// its number.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import {cleanup, render} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {SyncCell} from './CustomGridCell';

function cell(value: number) {
	const {container} = render(<SyncCell value={value} />);
	const cls = container.querySelector('svg')?.getAttribute('class') ?? '';
	const shown = {text: container.textContent, colour: /MuiSvgIcon-color(\w+)/.exec(cls)?.[1]};
	cleanup();
	return shown;
}

beforeEach(async () => {
	await i18n.changeLanguage('en');
});
afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
});

describe('sync codes', () => {
	it.each([
		[0, 'OK', 'Success'],
		[1, 'Create failed', 'Error'],
		[2, 'Remove failed', 'Error'],
		[3, 'Change failed', 'Error'],
		[4, 'Unknown error', 'Error'],
		[5, 'In progress', 'Warning'],
		[9, 'Error(9)', 'Error'],
	])('shows %i as "%s" in %s', (code, text, colour) => {
		expect(cell(code)).toEqual({text, colour});
	});

	it.each([
		['ko', ['확인', '생성 실패', '제거 실패', '변경 실패', '알 수 없는 오류', '진행 중', '오류(6)']],
		['ja', ['OK', '作成失敗', '削除失敗', '変更失敗', '不明なエラー', '進行中', 'エラー(6)']],
	])('names every code in %s', async (lang, texts) => {
		await i18n.changeLanguage(lang);
		expect([0, 1, 2, 3, 4, 5, 6].map(code => cell(code).text)).toEqual(texts);
	});
});
