import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { i18n } from '@/shared/i18n';
import { ExternalCollaborationCard } from './ExternalCollaborationCard';
import type { ExternalCollaboration } from '@/shared/types/workitem';

afterEach(async () => { cleanup(); await act(async () => { await i18n.changeLanguage('zh-CN'); }); });

function collaboration(overrides: Partial<ExternalCollaboration> = {}): ExternalCollaboration {
  return {
    provider: 'AONE',
    externalProjectId: '2087214',
    externalWorkitemId: '86623162',
    externalUrl: 'https://project.aone.example/86623162',
    sourceStatusId: '1807',
    sourceStatusName: 'Released, pending requester acceptance',
    sourceLifecycle: 'ACTIVE',
    reporter: null,
    businessOwner: null,
    principalRelations: [],
    lastSyncAt: '2026-10-12T08:00:00Z',
    syncStatus: 'HEALTHY',
    lastErrorCode: null,
    lastError: null,
    ...overrides,
  };
}

describe('ExternalCollaborationCard existing sync statuses', () => {
  it('localizes attention status without translating source diagnostics', async () => {
    render(<ExternalCollaborationCard collaboration={collaboration({
      syncStatus: 'ACTION_REQUIRED',
      lastErrorCode: 'SOURCE_UNAVAILABLE',
      lastError: 'Source raw diagnostic',
    })} />);
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
    expect(screen.getByText('Source raw diagnostic')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
    expect(screen.getByText('SOURCE_UNAVAILABLE')).toBeInTheDocument();
    expect(screen.getByText('Source raw diagnostic')).toBeInTheDocument();
  });

  it('does not render an alert for a healthy sync even when a stale error is still attached', () => {
    const view = render(<ExternalCollaborationCard collaboration={collaboration({
      syncStatus: 'HEALTHY',
      lastErrorCode: null,
      lastError: 'This item is executing; the previous sync is deferred',
    })} />);

    expect(screen.getByText('Sync healthy')).toBeInTheDocument();
    expect(view.container.querySelector('.ant-alert')).toBeNull();
  });
});
