import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { DebugLogList } from './DebugLogList';

function renderList(workitemId = '200') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ConfigProvider locale={zhCN}>
        <DebugLogList workitemId={workitemId} />
      </ConfigProvider>
    </QueryClientProvider>,
  );
}

const ok = (data: unknown) =>
  HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });

describe('DebugLogList', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders nothing when the workitem has no debug logs', async () => {
    server.use(http.get('/api/debug-logs', () => ok([])));

    const { container } = renderList();

    await waitFor(() => expect(container.firstChild).toBeNull());
  });

  it('lists every round with status, size and download link', async () => {
    server.use(http.get('/api/debug-logs', () => ok([
      {
        id: 1, sourceType: 'WORKITEM', sourceId: 200, dispatchId: 900, agentId: 400,
        runNo: 1, dispatchStatus: 'SUCCEEDED', objectKey: 'debug/200/DevAgent-run-1.log.gz',
        sizeBytes: 2048, sha256: null, truncated: false, uploadChannel: 'DIRECT',
        status: 'UPLOADED', errorMessage: null, gmtCreate: '2026-09-04',
        downloadUrl: 'https://oss/get?sig=1',
      },
      {
        id: 2, sourceType: 'WORKITEM', sourceId: 200, dispatchId: 901, agentId: 400,
        runNo: 2, dispatchStatus: 'CANCELED', objectKey: 'debug/200/DevAgent-run-2.log.gz',
        sizeBytes: 3145728, sha256: null, truncated: true, uploadChannel: 'RELAY',
        status: 'FAILED', errorMessage: 'presign rejected', gmtCreate: '2026-09-04',
        downloadUrl: null,
      },
    ])));

    renderList();

    expect(await screen.findByText('Round 1')).toBeInTheDocument();
    expect(screen.getByText('Round 2')).toBeInTheDocument();
    expect(screen.getByText('Truncated')).toBeInTheDocument();
    expect(screen.getByText('presign rejected')).toBeInTheDocument();
    expect(screen.getByText(/3.0 MB/)).toBeInTheDocument();

    const downloads = screen.getAllByRole('link', { name: /Download/ });
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toHaveAttribute('href', 'https://oss/get?sig=1');
  });

  /**
   * Hard contract (S9/S12 review): errorMessage on UPLOADED rows is a Writer Close wrap-up note and
   * must render with warning semantics, not danger; only FAILED rows use danger;
   * UPLOADED rows with a null errorMessage render no error text at all;
   * dispatch_status may be a non-terminal transient value (RUNNING, the relay backfill path) and is displayed as-is;
   * rows with a null downloadUrl render no download link.
   */
  it('shows UPLOADED close note as warning, FAILED error as danger, and RUNNING status verbatim', async () => {
    server.use(http.get('/api/debug-logs', () => ok([
      {
        id: 3, sourceType: 'WORKITEM', sourceId: 200, dispatchId: 902, agentId: 400,
        runNo: 3, dispatchStatus: 'RUNNING', objectKey: 'debug/200/DevAgent-run-3.log.gz',
        sizeBytes: 1024, sha256: null, truncated: false, uploadChannel: 'RELAY',
        status: 'UPLOADED', errorMessage: 'writer close note', gmtCreate: '2026-09-04',
        downloadUrl: 'https://oss/get?sig=3',
      },
      {
        id: 4, sourceType: 'WORKITEM', sourceId: 200, dispatchId: 903, agentId: 400,
        runNo: 4, dispatchStatus: 'FAILED', objectKey: 'debug/200/DevAgent-run-4.log.gz',
        sizeBytes: null, sha256: null, truncated: false, uploadChannel: null,
        status: 'FAILED', errorMessage: 'relay rejected', gmtCreate: '2026-09-04',
        downloadUrl: null,
      },
      {
        id: 5, sourceType: 'WORKITEM', sourceId: 200, dispatchId: 904, agentId: 400,
        runNo: 5, dispatchStatus: 'SUCCEEDED', objectKey: 'debug/200/DevAgent-run-5.log.gz',
        sizeBytes: 2048, sha256: null, truncated: false, uploadChannel: 'DIRECT',
        status: 'UPLOADED', errorMessage: null, gmtCreate: '2026-09-04',
        downloadUrl: 'https://oss/get?sig=5',
      },
    ])));

    const { container } = renderList();

    const note = await screen.findByText('writer close note');
    expect(note).toHaveClass('ant-typography-warning');
    expect(note).not.toHaveClass('ant-typography-danger');

    const failed = screen.getByText('relay rejected');
    expect(failed).toHaveClass('ant-typography-danger');

    // UPLOADED rows with a null errorMessage (round 5) render no error text at all
    expect(screen.getByText('Round 5')).toBeInTheDocument();
    expect(container.querySelectorAll('.ant-typography-warning')).toHaveLength(1);
    expect(container.querySelectorAll('.ant-typography-danger')).toHaveLength(1);

    // Non-terminal dispatch_status is displayed as-is, not filtered by a whitelist
    expect(screen.getByText('Running')).toBeInTheDocument();

    // FAILED rows with a null downloadUrl have no download link
    const downloads = screen.getAllByRole('link', { name: /Download/ });
    expect(downloads).toHaveLength(2);
    expect(downloads[0]).toHaveAttribute('href', 'https://oss/get?sig=3');
    expect(downloads[1]).toHaveAttribute('href', 'https://oss/get?sig=5');
  });
});
