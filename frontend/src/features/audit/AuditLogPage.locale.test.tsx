import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { i18n } from '@/shared/i18n';
import { AuditLogPage } from './AuditLogPage';
import type { AuditLog } from './api';

const ok = (data: unknown) => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });

const record: AuditLog = {
  id: 1,
  module: 'WORKITEM',
  action: 'DELETE',
  riskLevel: 'high',
  actorId: 7,
  actorType: 'HUMAN',
  actorName: 'Zhang San',
  targetType: 'workitem',
  targetId: 42,
  detail: null,
  detailJson: '{"triggerType":"EVENT","triggerSource":"USER_CLICK","eventType":"workitem.delete","message":"Deleted work item aone#123"}',
  gmtCreate: '2026-07-01T10:11:12',
};

const language = (locale: string) => act(async () => { await i18n.changeLanguage(locale); });

let requests: string[] = [];

function stubAudit(rows: AuditLog[], total: number) {
  server.use(
    http.get('/api/audit-logs', ({ request }) => {
      requests.push(request.url);
      return ok(rows);
    }),
    http.get('/api/audit-logs/count', ({ request }) => {
      requests.push(request.url);
      return ok(total);
    }),
  );
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter><AuditLogPage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AuditLogPage v2 locale boundary', () => {
  beforeEach(async () => {
    requests = [];
    window.localStorage.clear();
    await i18n.changeLanguage('zh-CN');
  });

  afterEach(async () => {
    await i18n.changeLanguage('zh-CN');
  });

  it('translates labels while keeping filters, drawer JSON and requests stable', async () => {
    stubAudit([record], 23);
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('23 records in current filter')).toBeInTheDocument();
    expect(screen.getByText('Audit logs')).toBeInTheDocument();
    expect(await screen.findByText(/Audit trail of human and digital-worker operations in this workspace/)).toBeInTheDocument();
    for (const name of ['Time', 'Actor', 'Module / Action', 'Risk', 'Target', 'Trigger / Event', 'Summary']) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('23 records')).toBeInTheDocument();
    expect(screen.getByText('Work item')).toBeInTheDocument();
    expect(screen.getByText('High')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search detail keywords')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Start date')).toBeInTheDocument();
    expect(screen.getByText('All modules')).toBeInTheDocument();

    await user.click(screen.getByText('Zhang San'));
    const dialog = await screen.findByRole('dialog');
    const full = within(dialog).getByRole('region', { name: 'Full record' });
    const json = full.querySelector('code')?.textContent;
    expect(json).toBe(JSON.stringify(record, null, 2));
    const frozen = [...requests];

    await language('en-US');

    expect(screen.getByText('Audit logs')).toBeInTheDocument();
    expect(screen.getByText(/Audit trail of human and digital-worker operations in this workspace/)).toBeInTheDocument();
    for (const name of ['Time', 'Actor', 'Module / Action', 'Risk', 'Target', 'Trigger / Event', 'Summary']) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('23 records in current filter')).toBeInTheDocument();
    expect(screen.getByText('23 records')).toBeInTheDocument();
    expect(screen.getByText('Work item')).toBeInTheDocument();
    expect(screen.getByText('High')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Risk level definition' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search detail keywords')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Start date')).toBeInTheDocument();
    expect(screen.getByText('All modules')).toBeInTheDocument();
    expect(screen.getByText('Audit log details')).toBeInTheDocument();
    expect(within(dialog).getByRole('region', { name: 'Full record' }).querySelector('code')?.textContent).toBe(json);
    expect(requests).toEqual(frozen);

    await user.click(screen.getByRole('combobox', { name: 'Risk' }));
    await user.click(await screen.findByText('High', { selector: '.ant-select-item-option-content' }));
    await waitFor(() => expect(requests.some((url) => new URL(url).searchParams.get('riskLevel') === 'high')).toBe(true));
    expect(within(dialog).getByRole('region', { name: 'Full record' }).querySelector('code')?.textContent).toBe(json);

    await language('zh-CN');
    expect(screen.getByText('23 records in current filter')).toBeInTheDocument();
    expect(within(dialog).getByRole('region', { name: 'Full record' }).querySelector('code')?.textContent).toBe(json);
  });

  it.each([0, 1, 2])('renders the count chip plural for %i records in both languages', async (count) => {
    stubAudit(count === 0 ? [] : [record], count);
    renderPage();

    // zh-CN only defines the _other plural category, so the chip stays plural for one before switching to en-US.
    expect(await screen.findByText(`${count} records in current filter`)).toBeInTheDocument();
    await language('en-US');
    expect(screen.getByText(count === 1 ? '1 record in current filter' : `${count} records in current filter`)).toBeInTheDocument();
  });

  it('translates the load failure alert', async () => {
    server.use(
      http.get('/api/audit-logs', () => HttpResponse.json({ success: false, code: '500', message: 'boom' }, { status: 500 })),
      http.get('/api/audit-logs/count', () => ok(0)),
    );
    renderPage();

    expect(await screen.findByText('Failed to load audit logs. Please try again later')).toBeInTheDocument();
    await language('en-US');
    expect(screen.getByText('Failed to load audit logs. Please try again later')).toBeInTheDocument();
  });
});
