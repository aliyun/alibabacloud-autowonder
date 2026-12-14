import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { MemberRoleSettingsPage } from './MemberRoleSettingsPage';

vi.mock('./MembersPage', () => ({
  MembersPage: () => <div>Member management content</div>,
}));

describe('MemberRoleSettingsPage', () => {
  it('renders only member management without a role tab', () => {
    render(
      <MemoryRouter>
        <MemberRoleSettingsPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('Member management content')).toBeInTheDocument();
    expect(screen.queryByText('Roles')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });
});
