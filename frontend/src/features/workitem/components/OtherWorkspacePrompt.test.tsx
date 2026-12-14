import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse, delay } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { OtherWorkspacePrompt } from './OtherWorkspacePrompt';
import type { WorkitemOwningWorkspace } from '../otherWorkspace';

const OWNING: WorkitemOwningWorkspace = { workspaceId: 2, workspaceName: 'AutoWonder Self-Iteration' };
const SWITCH_URL = '/api/workspaces/2/switch';

function ok<T>(data: T) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

function renderPrompt(owning: WorkitemOwningWorkspace = OWNING) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/workitems/9']}>
        <LocationProbe />
        <Routes>
          <Route path="/workitems/9" element={<OtherWorkspacePrompt owning={owning} />} />
          <Route path="/workitems" element={<div>Work item list page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useAuthStore.setState({
    accessToken: 'old-token',
    accessLevel: 'READ_WRITE',
    currentWorkspace: { id: 1, name: 'AI R&D Efficiency', description: '' },
  });
});

afterEach(() => {
  useAuthStore.getState().clear();
});

describe('OtherWorkspacePrompt', () => {
  it('shows the current project → target project handoff', () => {
    renderPrompt();

    expect(screen.getByRole('heading', { name: 'Open a work item from another project' })).toBeInTheDocument();
    expect(screen.getByText('This work item is not in your current project. Switch to open it.')).toBeInTheDocument();
    expect(screen.getByText('Current project')).toBeInTheDocument();
    expect(screen.getByText('AI R&D Efficiency')).toBeInTheDocument();
    expect(screen.getByText('Target project')).toBeInTheDocument();
    expect(screen.getByText('AutoWonder Self-Iteration')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to "AutoWonder Self-Iteration" and open' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to work item list' })).toBeInTheDocument();
  });

  it('switches in place without navigating away', async () => {
    server.use(http.post(SWITCH_URL, () => ok({ accessToken: 'new-token', accessLevel: 'READ_WRITE' })));
    renderPrompt();

    await userEvent.click(screen.getByRole('button', { name: 'Switch to "AutoWonder Self-Iteration" and open' }));

    await waitFor(() => expect(useAuthStore.getState().accessToken).toBe('new-token'));
    expect(useAuthStore.getState().currentWorkspace).toMatchObject({ id: 2, name: 'AutoWonder Self-Iteration' });
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/workitems/9');
    expect(screen.getByRole('heading', { name: 'Open a work item from another project' })).toBeInTheDocument();
  });

  it('keeps the failure inline and retries without leaving the card', async () => {
    let calls = 0;
    server.use(http.post(SWITCH_URL, () => {
      calls += 1;
      return calls === 1
        ? HttpResponse.json(
          { success: false, code: '50000', message: 'The target project is temporarily unavailable', traceId: null, data: null },
          { status: 500 },
        )
        : ok({ accessToken: 'retried-token', accessLevel: 'READ_WRITE' });
    }));
    renderPrompt();

    await userEvent.click(screen.getByRole('button', { name: 'Switch to "AutoWonder Self-Iteration" and open' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Switch failed: The target project is temporarily unavailable');

    await userEvent.click(screen.getByRole('button', { name: 'Retry switch' }));

    await waitFor(() => expect(useAuthStore.getState().accessToken).toBe('retried-token'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('returns to the work item list instead of an error page', async () => {
    renderPrompt();

    await userEvent.click(screen.getByRole('button', { name: 'Back to work item list' }));

    expect(screen.getByText('Work item list page')).toBeInTheDocument();
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/workitems');
  });

  it('locks both actions while the switch request is in flight', async () => {
    let calls = 0;
    server.use(http.post(SWITCH_URL, async () => {
      calls += 1;
      await delay('infinite');
      return ok({ accessToken: 'never', accessLevel: 'READ_WRITE' });
    }));
    renderPrompt();

    await userEvent.click(screen.getByRole('button', { name: 'Switch to "AutoWonder Self-Iteration" and open' }));

    const switching = await screen.findByRole('button', { name: /Switching/ });
    // The antd loading button blocks repeat clicks via a class name, not native disabled
    expect(switching).toHaveClass('ant-btn-loading');
    expect(screen.getByRole('button', { name: 'Back to work item list' })).toBeDisabled();

    await userEvent.click(switching);
    expect(calls).toBe(1);
  });

  it('truncates a long project name but keeps it reachable via title', () => {
    const longName = 'Alibaba Group-Cloud Intelligence-R&D Efficiency Platform-2026';
    renderPrompt({ workspaceId: 3, workspaceName: longName });

    expect(screen.getByText(longName)).toHaveAttribute('title', longName);
  });

  it('falls back to a plain Current project label when the session has no project name', () => {
    useAuthStore.setState({ currentWorkspace: null });
    renderPrompt();

    // The label and the placeholder value share the same copy, so there are two occurrences
    expect(screen.getAllByText('Current project')).toHaveLength(2);
  });
});
