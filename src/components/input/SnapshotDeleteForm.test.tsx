//---------------------------------------------------------
// The type-to-confirm field of a snapshot delete has no hover help. The
// snapshot name is operator data: it must not go through the locale lookup,
// and the sentence above the field already quotes it as typed.
//---------------------------------------------------------
import i18n from 'locales/i18n';
import {cleanup, render} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import SnapshotDeleteForm from './SnapshotDeleteForm';

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage('en');
});

it('shows the snapshot name in no tooltip and quotes it as typed, also when the name equals a locale key', async () => {
	await i18n.changeLanguage('ko');
	const {container} = render(<SnapshotDeleteForm name="Name" onChange={vi.fn()} />);
	expect(container.querySelector('[title]:not([title=""])')).toBeNull();
	expect(container.textContent).toContain('Name');
});
