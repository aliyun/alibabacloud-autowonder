import { i18n } from '@/shared/i18n';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { SquadTemplateGallery } from './SquadTemplateGallery';

function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}{location.search}</div>;
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={createMemoryRouter([{ path: '*', element: <><SquadTemplateGallery /><LocationDisplay /></> }], { initialEntries: ['/sdlcs'] })} />
    </QueryClientProvider>,
  );
}

const mockTemplates = [
  {
    id: 1,
    name: 'Solo Dev',
    description: 'Single agent squad',
    squadSize: 1,
    icon: 'solo',
    tags: ['simple'],
    system: true,
  },
];

const mockDetail = {
  id: 1,
  name: 'Solo Dev',
  description: 'Single agent squad',
  squadSize: 1,
  icon: 'solo',
  tags: ['simple'],
  system: true,
  squad: { name: 'Solo Squad', description: 'Auto-created' },
  agents: [
    {
      name: 'Dev Agent',
      roleCode: 'AW_DEV',
      roleName: 'Developer',
      responsibilities: 'Write code',
      sdlc: {
        name: 'Standard',
        description: 'Standard flow',
        steps: [{ order: 1, name: 'Code', kind: 'WORK' }],
      },
    },
  ],
};

describe('SquadTemplateGallery', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    vi.restoreAllMocks();
  });

  it('renders template cards', async () => {
    server.use(
      http.get('/api/squad-templates', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: mockTemplates,
      })),
    );
    renderPage();
    expect(await screen.findByText('Solo Dev')).toBeInTheDocument();
    expect(screen.getByText('1-person squad')).toBeInTheDocument();
  });

  it('navigates to the squads hub tab after applying a template', async () => {
    server.use(
      http.get('/api/squad-templates', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: mockTemplates,
      })),
      http.get('/api/squad-templates/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: mockDetail,
      })),
      http.post('/api/squad-templates/1/apply', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { squadId: 42, agents: [{ agentId: 1, roleName: 'Developer', roleCode: 'AW_DEV' }] },
      })),
    );
    renderPage();

    const applyButtons = await screen.findAllByText('Create from this template');
    await userEvent.click(applyButtons[0]);

    const confirmBtn = await screen.findByText('Confirm creation');
    await userEvent.click(confirmBtn);

    await waitFor(() => {
      const locationEl = screen.getByTestId('location');
      expect(locationEl.textContent).toBe('/squads');
    });
  });

  it('shows backend error with traceId in the confirm dialog and retries successfully', async () => {
    let applyCalls = 0;
    server.use(
      http.get('/api/squad-templates', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: mockTemplates,
      })),
      http.post('/api/squad-templates/1/apply', () => {
        applyCalls += 1;
        if (applyCalls === 1) {
          // Real root-cause shape: a NOT NULL constraint violation is mapped by GlobalExceptionHandler to 409 + data conflict
          return HttpResponse.json({
            success: false, code: '10409', message: 'Data conflict. Refresh the page and try again', data: null,
            traceId: 'trace-409',
          }, { status: 409 });
        }
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { squadId: 42, agents: [{ agentId: 1, roleName: 'Developer', roleCode: 'AW_DEV' }] },
        });
      }),
    );
    renderPage();

    const applyButtons = await screen.findAllByText('Create from this template');
    await userEvent.click(applyButtons[0]);

    await userEvent.click(await screen.findByText('Confirm creation'));

    expect(await screen.findByText('Creation failed')).toBeInTheDocument();
    expect(screen.getByText(/Data conflict\. Refresh the page and try again/)).toBeInTheDocument();
    expect(screen.getByText(/trace-409/)).toBeInTheDocument();

    // After failure it stays on the current page; the confirm dialog remains open and operable
    expect(screen.getByTestId('location').textContent).toBe('/sdlcs');
    expect(screen.getByText('Confirm creation')).toBeInTheDocument();

    // Once loading clears it can be retried; the second attempt succeeds and navigates
    await userEvent.click(screen.getByText('Confirm creation'));
    await waitFor(() => {
      expect(screen.getByTestId('location').textContent).toBe('/squads');
    });
    expect(applyCalls).toBe(2);
  });

  it('shows a friendly message on network failure and keeps the dialog cancellable', async () => {
    server.use(
      http.get('/api/squad-templates', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: mockTemplates,
      })),
      http.post('/api/squad-templates/1/apply', () => HttpResponse.error()),
    );
    renderPage();

    const applyButtons = await screen.findAllByText('Create from this template');
    await userEvent.click(applyButtons[0]);

    await userEvent.click(await screen.findByText('Confirm creation'));

    expect(await screen.findByText('Network error. Creation failed; try again later.')).toBeInTheDocument();
    expect(screen.getByTestId('location').textContent).toBe('/sdlcs');

    // The cancel label is the app's i18n copy (actions.cancel), rendered as "Cancel".
    // A closed modal's content stays in the DOM; use the hidden wrap as the real close criterion (same pattern as the ExecutorListPage tests)
    const confirmWrap = screen.getByText('Create a squad from “Solo Dev”')
      .closest('.ant-modal-wrap') as HTMLElement;
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(confirmWrap.style.display).toBe('none');
    });
  });

  it('shows the server message without traceId suffix when traceId is absent', async () => {
    server.use(
      http.get('/api/squad-templates', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: mockTemplates,
      })),
      http.post('/api/squad-templates/1/apply', () => HttpResponse.json({
        success: false, code: '15010', message: 'Template not found', data: null, traceId: null,
      })),
    );
    renderPage();

    const applyButtons = await screen.findAllByText('Create from this template');
    await userEvent.click(applyButtons[0]);

    await userEvent.click(await screen.findByText('Confirm creation'));

    expect(await screen.findByText('Template not found')).toBeInTheDocument();
    expect(screen.queryByText(/TraceId/)).not.toBeInTheDocument();
  });

  it('falls back to a default message when the server message is empty', async () => {
    server.use(
      http.get('/api/squad-templates', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: mockTemplates,
      })),
      http.post('/api/squad-templates/1/apply', () => HttpResponse.json({
        success: false, code: '15000', message: '', data: null, traceId: null,
      })),
    );
    renderPage();

    const applyButtons = await screen.findAllByText('Create from this template');
    await userEvent.click(applyButtons[0]);

    await userEvent.click(await screen.findByText('Confirm creation'));

    expect(await screen.findByText('Creation failed; try again later.')).toBeInTheDocument();
  });
});

it('refreshes known role chips and independent member subtitles without translating custom template content', async () => {
  const { i18n } = await import('@/shared/i18n');
  const { act } = await import('@testing-library/react');
  const ok = (data: unknown) => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
  const agents = [
    { ...mockDetail.agents[0], roleCode: 'QA', roleName: '测试工程师', name: '<em>Agent</em>', responsibilities: 'Original responsibilities' },
    { ...mockDetail.agents[0], roleCode: 'constructor', roleName: '<b>User role</b>' },
  ];
  server.use(http.get('/api/squad-templates', () => ok(mockTemplates)), http.get('/api/squad-templates/1', () => ok({ ...mockDetail, agents })));
  const { container } = renderPage();
  await userEvent.click(await screen.findByText('Solo Dev'));
  await screen.findByText('<em>Agent</em>');
  await act(async () => { await i18n.changeLanguage('en-US'); });
  try {
    expect(screen.getAllByText('QA engineer')).toHaveLength(2);
    expect(screen.getAllByText('<b>User role</b>')).toHaveLength(2);
    expect(screen.getByText('Original responsibilities')).toBeInTheDocument();
    expect(screen.getAllByText(/SDLC steps · Standard/)).toHaveLength(2);
    expect(container.querySelector('em')).toBeNull();
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(screen.getAllByText('QA engineer')).toHaveLength(2);
  } finally { await act(async () => { await i18n.changeLanguage('zh-CN'); }); }
});

it.each([
  [HttpResponse.error, 'Network error. Creation failed; try again later.', 'Network error. Creation failed; try again later.'],
  [() => HttpResponse.json({ success: false, code: '15000', message: '', traceId: null }), 'Creation failed; try again later.', 'Creation failed; try again later.'],
  [() => HttpResponse.json({ success: false, code: '15000', message: '<b>Original reason</b>', traceId: 'trace-1' }), '<b>Original reason</b> (TraceId: trace-1)', '<b>Original reason</b> (TraceId: trace-1)'],
])('refreshes the retained failed apply dialog in the current locale', async (respond, zh, en) => {
  const { i18n } = await import('@/shared/i18n');
  const { act } = await import('@testing-library/react');
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  server.use(http.get('/api/squad-templates', () => HttpResponse.json({ success: true, data: mockTemplates })), http.post('/api/squad-templates/1/apply', () => respond()));
  renderPage();
  await userEvent.click(await screen.findByText('Create from this template'));
  await userEvent.click(screen.getByText('Confirm creation'));
  await screen.findByText(zh);
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(await screen.findByText(en)).toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: 'Create a squad from “Solo Dev”' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Confirm creation' })).toBeInTheDocument();
  expect(screen.getByText('1-person squad')).toBeInTheDocument();
  expect(screen.getByTestId('location')).toHaveTextContent('/sdlcs');
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
});

afterEach(async () => { await i18n.changeLanguage('zh-CN'); });

it.each([[0, '0-person squad'], [1, '1-person squad'], [3, '3-person squad']])('refreshes card and independent preview counts with %s members', async (squadSize, count) => {
  const { act } = await import('@testing-library/react');
  server.use(http.get('/api/squad-templates', () => HttpResponse.json({ success: true, data: [{ ...mockTemplates[0], squadSize }] })), http.get('/api/squad-templates/1', () => HttpResponse.json({ success: true, data: { ...mockDetail, squadSize } })));
  renderPage();
  await userEvent.click(await screen.findByText('Solo Dev'));
  await screen.findByText('Collaboration workflow');
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getAllByText(count)).toHaveLength(2);
  expect(screen.getByText('Collaboration workflow')).toBeInTheDocument();
  expect(screen.getByText('Member details')).toBeInTheDocument();
  expect(screen.getByText('WORK')).toBeInTheDocument();
  expect(screen.getByText('Write code')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(2);
});
