import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { OwnerTransferModal } from './OwnerTransferModal';

const candidates = [
  {
    userId: 2,
    username: 'dev',
    email: 'dev@example.com',
    nickname: 'Developer',
    joinedAt: '2026-07-01',
    owner: false,
    accessLevel: 'READ_WRITE' as const,
    identityTags: ['Development'],
    readOnlyDomains: [],
    roleId: 12, roleCode: 'READ_WRITE', roleName: null,
  },
];

describe('OwnerTransferModal', () => {
  it('requires an explicit target selection before transfer', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <OwnerTransferModal
        open
        candidates={candidates}
        loading={false}
        onClose={() => undefined}
        onConfirm={onConfirm}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Transfer workspace Owner' });
    const submit = within(dialog).getByRole('button', { name: 'Confirm transfer' });
    expect(submit).toBeDisabled();
    expect(onConfirm).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('combobox', { name: 'Target member' }));
    await user.click(await screen.findByText('Developer (dev@example.com)'));
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(onConfirm).toHaveBeenCalledWith(2);
  });
});
