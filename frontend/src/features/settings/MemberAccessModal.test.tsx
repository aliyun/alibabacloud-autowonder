import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Form } from 'antd';
import { i18n } from '@/shared/i18n';
import { mockRoles } from '@/test/mocks/workspaceRoles';
import { MemberAccessModal } from './MemberAccessModal';

const member = {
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
};

describe('MemberAccessModal', () => {
  it('skips an initial closed reset but still clears real member drafts on close and reseeds another member', async () => {
    const original = Form.useForm;
    const reset = vi.fn();
    const useForm = vi.spyOn(Form, 'useForm').mockImplementation((...args: Parameters<typeof original>) => {
      const result = original(...args);
      const instance = result[0];
      const actual = instance.resetFields;
      if (!vi.isMockFunction(actual)) vi.spyOn(instance, 'resetFields').mockImplementation((...fields: Parameters<typeof actual>) => { reset(); return actual(...fields); });
      return result;
    });
    const props = { loading: false, onClose: vi.fn(), onConfirm: vi.fn() };
    try {
      const view = render(<MemberAccessModal roles={mockRoles} {...props} open={false} member={null} />);
      expect(reset).not.toHaveBeenCalled();
      await act(async () => { await i18n.changeLanguage('en-US'); });
      expect(reset).not.toHaveBeenCalled();
      await act(async () => { await i18n.changeLanguage('zh-CN'); });
      view.rerender(<MemberAccessModal roles={mockRoles} {...props} open member={member} />);
      await userEvent.type(screen.getByRole('combobox', { name: 'Identity tags' }), 'raw user{enter}');
      expect(screen.getAllByText('raw user').length).toBeGreaterThan(0);
      view.rerender(<MemberAccessModal roles={mockRoles} {...props} open={false} member={null} />);
      expect(reset).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      view.rerender(<MemberAccessModal roles={mockRoles} {...props} open member={{ ...member, userId: 3, identityTags: ['Another member'] }} />);
      expect(screen.getAllByText('Another member').length).toBeGreaterThan(0);
      expect(screen.queryByText('raw user')).not.toBeInTheDocument();
      expect(props.onConfirm).not.toHaveBeenCalled();
    } finally { useForm.mockRestore(); await act(async () => { await i18n.changeLanguage('zh-CN'); }); }
  });

  it('submits one role and normalized identity tags', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <MemberAccessModal roles={mockRoles}
        open
        member={member}
        loading={false}
        onClose={() => undefined}
        onConfirm={onConfirm}
      />,
    );

    await user.click(screen.getByRole('combobox', { name: 'Role' }));
    await user.click(screen.getByText('Delivery Collaboration'));
    await user.type(screen.getByRole('combobox', { name: 'Identity tags' }), ' Acceptance reviewer {enter}');
    await user.click(screen.getByRole('button', { name: /Save/ }));

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith({
      roleId: 14,
      identityTags: ['Development', 'Acceptance reviewer'],
    }));
  });

  it('rejects more than eight tags and tags longer than 32 characters', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const firstRender = render(
      <MemberAccessModal roles={mockRoles}
        open
        member={{ ...member, identityTags: Array.from({ length: 8 }, (_, i) => `tag${i}`) }}
        loading={false}
        onClose={() => undefined}
        onConfirm={onConfirm}
      />,
    );

    await user.type(screen.getByRole('combobox', { name: 'Identity tags' }), 'ninth{enter}');
    await user.click(screen.getByRole('button', { name: /Save/ }));
    expect(await screen.findByText('Use at most 8 identity tags')).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();

    firstRender.unmount();
    render(
      <MemberAccessModal roles={mockRoles}
        open
        member={{ ...member, identityTags: [] }}
        loading={false}
        onClose={() => undefined}
        onConfirm={onConfirm}
      />,
    );
    await user.type(
      screen.getByRole('combobox', { name: 'Identity tags' }),
      `${'x'.repeat(33)}{enter}`,
    );
    await user.click(screen.getByRole('button', { name: /Save/ }));
    expect(await screen.findByText('Use at most 32 characters per identity tag')).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
