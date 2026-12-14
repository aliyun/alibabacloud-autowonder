import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { i18n } from '@/shared/i18n';
import { StatusTemplatePage } from './StatusTemplatePage';

const ok = (data: unknown) => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });

const template = {
  id: 1, workType: 'REQ', name: 'Requirement Default Flow', systemLabelKey: 'statusTemplate.REQ',
  isDefault: true, gmtCreate: '2026-07-01', gmtModified: '2026-07-01',
};

const detail = {
  ...template,
  nodes: [
    { id: 10, templateId: 1, code: 'new', name: 'New', systemLabelKey: 'statusNode.REQ.new', category: 'INIT', sort: 0, gmtCreate: '2026-07-01' },
    { id: 11, templateId: 1, code: 'developing', name: 'In Development', systemLabelKey: 'statusNode.REQ.developing', category: 'IN_PROGRESS', sort: 1, gmtCreate: '2026-07-01' },
    { id: 12, templateId: 1, code: 'released', name: 'Released', systemLabelKey: null, category: 'DONE', sort: 2, gmtCreate: '2026-07-01' },
  ],
  transitions: [
    { id: 100, templateId: 1, fromNodeId: 10, toNodeId: 11, name: 'Advance', systemLabelKey: 'statusTransition.forward', gmtCreate: '2026-07-01' },
    { id: 101, templateId: 1, fromNodeId: 11, toNodeId: 12, name: 'Custom transition', systemLabelKey: null, gmtCreate: '2026-07-01' },
    { id: 102, templateId: 1, fromNodeId: 11, toNodeId: 12, name: null, systemLabelKey: null, gmtCreate: '2026-07-01' },
  ],
};

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <StatusTemplatePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('status template system labels', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    server.use(
      http.get('/api/status-templates', () => ok([template])),
      http.get('/api/status-templates/1', () => ok(detail)),
    );
  });
  afterEach(async () => { await i18n.changeLanguage('zh-CN'); });

  it('translates seeded template, node and transition names while keeping authored names', async () => {
    renderPage();
    expect(await screen.findByText('New')).toBeInTheDocument();
    expect(screen.getByText('In Development')).toBeInTheDocument();
    expect(screen.getByText('Released')).toBeInTheDocument();
    expect(screen.getByText('Advance')).toBeInTheDocument();
    expect(screen.getByText('Custom transition')).toBeInTheDocument();

    await act(async () => { await i18n.changeLanguage('en-US'); });

    expect(await screen.findByText('New')).toBeInTheDocument();
    expect(screen.getByText('In Development')).toBeInTheDocument();
    expect(screen.getByText('Advance')).toBeInTheDocument();
    // The selected item text is "name · default"; after the system label is translated it still contains the English name
    expect(screen.getByText(/Requirement Default Flow/)).toBeInTheDocument();
    // Names without a source key and user-created transitions keep their original text
    expect(screen.getByText('Released')).toBeInTheDocument();
    expect(screen.getByText('Custom transition')).toBeInTheDocument();
  });
});
