import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ApiError } from '@/shared/types/common';
import { ImIdentityConflictAlert, workspaceChannelsUrl } from './ImIdentityConflictAlert';

function conflictError(data: unknown) {
  return new ApiError('10409', 'conflict', null, data);
}

describe('ImIdentityConflictAlert', () => {
  it('renders the required legacy-occupancy copy with visible workspace links', () => {
    render(<ImIdentityConflictAlert error={conflictError({
      reason: 'LEGACY_BINDING_OCCUPIED',
      workspaces: [{ workspaceId: 7, workspaceName: 'Project A' }],
      restricted: false,
    })} />);

    expect(screen.getByText('This bot configuration already exists in a Workspace. Delete the group-chat bot configuration in that original Workspace first.')).toBeInTheDocument();
    expect(screen.getByText('Workspaces using this configuration:')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Project A/ });
    expect(link).toHaveAttribute('href', '/workspaces?targetWorkspaceId=7&returnTo=%2Fintegrations%3Ftab%3Dchannels');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('Deleting the original binding interrupts its group-chat service.')).toBeInTheDocument();
  });

  it('marks unreadable occupants as restricted without exposing them', () => {
    render(<ImIdentityConflictAlert error={conflictError({
      reason: 'LEGACY_BINDING_OCCUPIED',
      workspaces: [],
      restricted: true,
    })} />);

    expect(screen.getByText('Another Workspace you cannot view also uses this configuration. Contact its administrator.')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('explains a deleted or unavailable occupying workspace', () => {
    render(<ImIdentityConflictAlert error={conflictError({
      reason: 'LEGACY_BINDING_OCCUPIED',
      workspaces: [],
      restricted: false,
    })} />);

    expect(screen.getByText('The Workspace using this configuration was deleted or its entry is unavailable. Contact its administrator.')).toBeInTheDocument();
  });

  it('separates notification/group-chat conflicts from legacy occupancy', () => {
    const { rerender } = render(<ImIdentityConflictAlert error={conflictError({
      reason: 'NOTIFY_GROUP_IDENTITY_CONFLICT',
      workspaces: [],
      restricted: false,
    })} />);
    expect(screen.getByText('The bot application configuration conflicts. Check the application identity and credentials, then try again.')).toBeInTheDocument();
    expect(screen.queryByText('Deleting the original binding interrupts its group-chat service.')).not.toBeInTheDocument();

    rerender(<ImIdentityConflictAlert error={conflictError({
      reason: 'SHARED_IDENTITY_OCCUPIED',
      workspaces: [],
      restricted: false,
    })} />);
    expect(screen.getByText('This application identity is already used by the platform group-chat bot; use another identity.')).toBeInTheDocument();
  });

  it('renders nothing for errors without a structured reason', () => {
    const { container } = render(<ImIdentityConflictAlert error={new Error('plain failure')} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('builds a workspace-scoped deep link that performs the switch on the workspace page', () => {
    expect(workspaceChannelsUrl(42)).toBe(
      '/workspaces?targetWorkspaceId=42&returnTo=%2Fintegrations%3Ftab%3Dchannels',
    );
  });
});
