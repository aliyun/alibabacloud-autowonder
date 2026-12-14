import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GroupBindingDetailDrawer, type GroupBindingDetailModel } from './GroupBindingDetailDrawer';

function model(overrides: Partial<GroupBindingDetailModel> = {}): GroupBindingDetailModel {
  return {
    bindingMode: 'SHARED',
    groupId: 'cid_full_group_identity_value_that_is_long',
    agentLabel: 'Project administrator',
    robotIdentity: 'ding_shared_app',
    transportLabel: 'Stream',
    enabled: true,
    diagnostics: [{ label: 'Health', value: 'Managed by the platform' }],
    ...overrides,
  };
}

describe('GroupBindingDetailDrawer', () => {
  it('shows the complete group id, technical fields and no secret section', () => {
    render(
      <GroupBindingDetailDrawer
        open
        model={model()}
        onClose={() => undefined}
        onEdit={() => undefined}
        onDelete={() => undefined}
      />,
    );

    const drawer = within(screen.getByRole('dialog', { name: 'Binding details' }));
    expect(drawer.getByText('cid_full_group_identity_value_that_is_long')).toBeInTheDocument();
    // Group confirmation was removed: the read-only details no longer describe it.
    expect(drawer.queryByText('Group confirmation')).not.toBeInTheDocument();
    expect(drawer.getByText('ding_shared_app')).toBeInTheDocument();
    expect(drawer.getByText('Project administrator')).toBeInTheDocument();
    expect(drawer.getByText('Stream')).toBeInTheDocument();
    expect(drawer.getByText(/Managed by the platform/)).toBeInTheDocument();
    expect(drawer.getByText('No secrets are shown in details.')).toBeInTheDocument();
  });

  it('shows legacy rows without a fabricated group id or confirmation action', () => {
    render(
      <GroupBindingDetailDrawer
        open
        model={model({ bindingMode: 'LEGACY', groupId: null })}
        onClose={() => undefined}
        onEdit={() => undefined}
        onDelete={() => undefined}
      />,
    );
    const legacy = within(screen.getByRole('dialog', { name: 'Binding details' }));
    expect(legacy.getByText('No group ID (bound by application identity)')).toBeInTheDocument();
    expect(legacy.queryByText('No confirmation needed')).not.toBeInTheDocument();
    expect(legacy.queryByRole('button', { name: 'Continue confirmation' })).not.toBeInTheDocument();
  });

  it('confirms deletion inside the read-only details before invoking it', async () => {
    const onDelete = vi.fn();
    const user = userEvent.setup();
    render(
      <GroupBindingDetailDrawer
        open
        model={model()}
        onClose={() => undefined}
        onEdit={() => undefined}
        onDelete={onDelete}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Delete binding' }));
    expect(onDelete).not.toHaveBeenCalled();
    const confirm = within(await screen.findByRole('tooltip'));
    await user.click(confirm.getByRole('button', { name: 'Delete binding' }));
    expect(onDelete).toHaveBeenCalledOnce();
  });
});
