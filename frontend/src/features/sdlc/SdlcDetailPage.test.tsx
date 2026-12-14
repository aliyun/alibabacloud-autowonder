import { i18n } from '@/shared/i18n';
import { message } from 'antd';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { SdlcDetailPage, RetryBudgetTooltipContent } from './SdlcDetailPage';
import { useAuthStore } from '@/shared/auth/store';

function renderPage(initialPath = '/sdlcs/1') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes><Route path="/sdlcs/:id" element={<SdlcDetailPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  server.use(http.get('/api/workspaces/current/members', () => HttpResponse.json({ success: true, data: [] })));
});

describe('SdlcDetailPage', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  });

  it('updates only stage timing on an enabled flow', async () => {
    const flow = { id: '1', name: 'Delivery', status: 'ENABLED', steps: [], stageTimingEnabled: false };
    const updates: unknown[] = [];
    server.use(
      http.get('/api/sdlcs/1', () => HttpResponse.json({ success: true, data: flow })),
      http.put('/api/sdlcs/1', async ({ request }) => {
        const update = await request.json() as { stageTimingEnabled: boolean };
        updates.push(update);
        flow.stageTimingEnabled = update.stageTimingEnabled;
        return HttpResponse.json({ success: true, data: flow });
      }),
    );
    renderPage();
    const toggle = await screen.findByRole('switch', { name: 'Record delivery stage timing' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(updates).toEqual([{ stageTimingEnabled: true }, { stageTimingEnabled: false }]);
  });

  it('defaults approvers to the creator and saves multiple members and identity tags', async () => {
    let saved: Record<string, unknown> | undefined;
    server.use(
      http.get('/api/sdlcs/1', () => HttpResponse.json({ success: true, data: {
        id: '1', name: 'Approver configuration', status: 'DRAFT', steps: [{ id: '10', stepOrder: 1, name: 'Write summary',
          kind: 'analysis', required: true, instructionMd: 'Write the acceptance summary', gatePolicyJson: '{"humanApprovalRequired":true}' }],
      } })),
      http.get('/api/workspaces/current/members', () => HttpResponse.json({ success: true, data: [
        { userId: 2, nickname: 'Approver A', username: 'reviewer-a', accessLevel: 'READ_WRITE', identityTags: ['Acceptance'] },
        { userId: 3, nickname: 'Viewer', username: 'reader', accessLevel: 'READ_ONLY', identityTags: [] },
      ] })),
      http.put('/api/sdlcs/1/steps/10', async ({ request }) => {
        saved = await request.json() as Record<string, unknown>; return HttpResponse.json({ success: true, data: { id: '10' } });
      }),
    );
    const { container } = renderPage();
    await screen.findByText('Approver configuration');
    fireEvent.click(container.querySelector('.ant-table-row button[aria-label="Edit step"]')!);
    expect(await screen.findByText('Work item creator (resolved after creation)')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Approvers' }));
    fireEvent.click(await screen.findByText('Approver A'));
    fireEvent.click(await screen.findByText('Identity tag: Acceptance'));
    expect(screen.queryByText('Viewer')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /OK|确\s*定/ }));
    await waitFor(() => expect(saved).toBeDefined());
    expect(JSON.parse(saved!.gatePolicyJson as string)).toEqual({ humanApprovalRequired: true,
      humanApprovers: { includeCreator: true, userIds: [2], identityTags: ['Acceptance'] } });
  });

  it('keeps invalid step confirmation inline with the raw instruction and no POST', async () => {
    let posts = 0;
    server.use(http.get('/api/sdlcs/1', () => HttpResponse.json({ success: true, data: { id: '1', name: 'raw', status: 'DRAFT', steps: [] } })), http.post('/api/sdlcs/1/steps', () => { posts++; return HttpResponse.json({ success: true, data: {} }); }));
    renderPage(); await screen.findByText('raw');
    fireEvent.click(screen.getByRole('button', { name: /Add step/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Execution instructions'), { target: { value: '<raw text>' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /OK|确\s*定/ }));
    expect(await screen.findByText('Enter a step name')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Execution instructions')).toHaveValue('<raw text>');
    expect(screen.getByRole('dialog')).toBe(dialog); expect(posts).toBe(0);
  });

  it('renders step chain with editor controls', async () => {
    server.use(
      http.get('/api/sdlcs/1', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: '1', name: 'Standard workflow', description: 'Standard development workflow', status: 'DRAFT',
            workType: 'REQUIREMENT', isDefault: 0, entryStepId: null, version: 1,
            gmtCreate: '2026-07-01',
            steps: [
              { id: '10', sdlcId: '1', stepOrder: 1, name: 'Requirement analysis', kind: 'analysis', instructionMd: 'Understand the requirement and judge whether it is feasible', checklistJson: '["Confirm boundaries"]', gatePolicyJson: null, required: true, timeoutSeconds: 600, retryBudget: 1 },
              { id: '11', sdlcId: '1', stepOrder: 2, name: 'Code implementation', kind: 'implementation', instructionMd: 'Complete the coding implementation in a worktree', checklistJson: null, gatePolicyJson: null, required: true, timeoutSeconds: null, retryBudget: null },
              { id: '12', sdlcId: '1', stepOrder: 3, name: 'Test verification', kind: 'test', instructionMd: 'Verify delivery quality', checklistJson: null, gatePolicyJson: null, required: true, timeoutSeconds: null, retryBudget: null },
            ],
          },
        });
      }),
    );
    renderPage();
    expect(await screen.findByText('Standard workflow')).toBeInTheDocument();
    expect(screen.getAllByText('Requirement analysis').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Code implementation').length).toBeGreaterThan(0);
    expect(screen.getByText('Step overview')).toBeInTheDocument();
    expect(screen.getByLabelText('Step 1: Requirement analysis')).toBeInTheDocument();
    expect(screen.getByLabelText('Step 2: Code implementation')).toBeInTheDocument();
    expect(screen.getByLabelText('Step 3: Test verification')).toBeInTheDocument();
    expect(screen.getByTestId('sdlc-step-overview-flow')).toHaveStyle({
      flexWrap: 'wrap',
      overflowX: 'visible',
    });
    // Prototype 14: the step overview card sits at the same card level as other panels (SectionCard/aw-card contract)
    expect(screen.getByTestId('sdlc-step-overview-card').className).toContain('aw-card');
    expect(screen.getAllByLabelText('Next step').length).toBe(2);
    expect(screen.getByText('Add step')).toBeInTheDocument();
    expect(screen.getByText('Step editing')).toBeInTheDocument();
    expect(screen.getAllByText('Execution instructions').length).toBeGreaterThan(0);
    expect(screen.queryByText('Role code')).not.toBeInTheDocument();
  });

  it('hides the AI-assisted design entry from the detail editor', async () => {
    server.use(
      http.get('/api/sdlcs/1', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: '1', name: 'Standard workflow', description: 'Standard development workflow', status: 'DRAFT',
            workType: 'REQUIREMENT', isDefault: 0, entryStepId: null, version: 1,
            gmtCreate: '2026-07-01',
            steps: [
              { id: '10', sdlcId: '1', stepOrder: 1, name: 'Requirement analysis', kind: 'analysis', instructionMd: 'Understand the requirement and judge whether it is feasible', checklistJson: null, gatePolicyJson: null, required: true, timeoutSeconds: null, retryBudget: null },
            ],
          },
        });
      }),
    );
    renderPage();

    await screen.findByText('Standard workflow');

    expect(screen.queryByRole('button', { name: /AI assistance/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Design SDLC with AI')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add step/ })).toBeInTheDocument();
  });

  it('shows locked state when ENABLED', async () => {
    server.use(
      http.get('/api/sdlcs/1', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: '1', name: 'Enabled workflow', description: '', status: 'ENABLED',
            workType: null, isDefault: 0, entryStepId: null, version: 2,
            gmtCreate: '2026-07-01',
            steps: [
              { id: '10', sdlcId: '1', stepOrder: 1, name: 'Development', kind: 'implementation', instructionMd: 'Complete development', checklistJson: null, gatePolicyJson: null, required: true, timeoutSeconds: null, retryBudget: null },
            ],
          },
        });
      }),
    );
    renderPage();
    expect(await screen.findByText('Enabled workflow')).toBeInTheDocument();
    expect(screen.getByText(/This workflow is enabled/)).toBeInTheDocument();
    // Prototype 14: the status tag appears in both the page header and the "Information" panel, twice in total
    expect(screen.getAllByText('Enabled')).toHaveLength(2);
    expect(screen.queryByText('ENABLED')).not.toBeInTheDocument();
  });

  it.each([
    ['DRAFT', 'Draft'],
    ['ENABLED', 'Enabled'],
    ['DISABLED', 'Disabled'],
  ])('displays localized label "%s" for status "%s"', async (status, label) => {
    server.use(
      http.get('/api/sdlcs/1', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: '1', name: 'Status test workflow', description: '', status,
            workType: null, isDefault: 0, entryStepId: null, version: 1,
            gmtCreate: '2026-07-01', steps: [],
          },
        });
      }),
    );
    renderPage();
    expect(await screen.findByText('Status test workflow')).toBeInTheDocument();
    // Prototype 14: the status tag appears once in the page header and once in the "Information" panel
    expect(screen.getAllByText(label)).toHaveLength(2);
    expect(screen.queryByText(status)).not.toBeInTheDocument();
  });

  it('keeps large snowflake id exact when loading detail', async () => {
    const largeId = '334208147726012416';
    let requestedPath = '';
    server.use(
      http.get(`/api/sdlcs/${largeId}`, ({ request }) => {
        requestedPath = new URL(request.url).pathname;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: largeId, name: 'Large ID workflow', description: '', status: 'DRAFT',
            workType: 'REQUIREMENT', isDefault: 0, entryStepId: null, version: 1,
            gmtCreate: '2026-07-01', steps: [],
          },
        });
      }),
    );

    renderPage(`/sdlcs/${largeId}`);

    expect(await screen.findByText('Large ID workflow')).toBeInTheDocument();
    expect(requestedPath).toBe(`/api/sdlcs/${largeId}`);
  });

  it('shows an empty overview when the SDLC has no steps', async () => {
    server.use(
      http.get('/api/sdlcs/1', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: '1', name: 'Empty workflow', description: '', status: 'DRAFT',
            workType: 'TASK', isDefault: 0, entryStepId: null, version: 1,
            gmtCreate: '2026-07-01', steps: [],
          },
        });
      }),
    );

    renderPage();

    expect(await screen.findByText('Empty workflow')).toBeInTheDocument();
    expect(screen.getByText('No steps yet. Add steps to see the workflow overview.')).toBeInTheDocument();
  });

  it('surfaces the server error message when saving a step fails', async () => {
    server.use(
      http.get('/api/sdlcs/1', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: '1', name: 'Error message workflow', description: '', status: 'DRAFT',
            workType: 'BUG', isDefault: 0, entryStepId: null, version: 1,
            gmtCreate: '2026-07-01',
            steps: [
              { id: '10', sdlcId: '1', stepOrder: 1, name: 'Requirement analysis', kind: 'analysis', instructionMd: 'Understand the requirement', checklistJson: null, gatePolicyJson: null, required: true, timeoutSeconds: null, retryBudget: null },
            ],
          },
        });
      }),
      http.put('/api/sdlcs/1/steps/10', () => {
        return HttpResponse.json({
          success: false, code: '10001', message: 'checklistJson is not valid JSON',
          traceId: null, data: null,
        }, { status: 400 });
      }),
    );

    const { container } = renderPage();
    expect(await screen.findByText('Error message workflow')).toBeInTheDocument();

    const editButton = container.querySelector('.ant-table-row button[aria-label="Edit step"]');
    expect(editButton).toBeTruthy();
    fireEvent.click(editButton!);

    const okButton = await screen.findByRole('button', { name: /OK|确\s*定/ });
    fireEvent.click(okButton);

    expect(await screen.findByText('checklistJson is not valid JSON')).toBeInTheDocument();
  });

  it.each([true, false])('sets human approval to %s while preserving other policy and transition fields', async (enabled) => {
    let capturedBody: Record<string, unknown> | null = null;
    server.use(
      http.get('/api/sdlcs/1', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: '1', name: 'Transition fields workflow', description: '', status: 'DRAFT',
            workType: 'BUG', isDefault: 0, entryStepId: null, version: 1,
            gmtCreate: '2026-07-01',
            steps: [
              {
                id: '10', sdlcId: '1', stepOrder: 1, name: 'Requirement analysis', kind: 'analysis',
                instructionMd: 'Understand the requirement', checklistJson: null,
                gatePolicyJson: JSON.stringify({ evidenceRequired: true, humanApprovalRequired: !enabled }),
                required: true, timeoutSeconds: 600, retryBudget: 2,
                code: 'STEP_1', handlerType: 'AGENT', handlerRoleRef: 'AW_CR',
                statusOnEnterCode: 'aone_172915',
                onSuccess: '{"to":"STEP_2"}', onFail: '{"to":"STOP"}',
              },
            ],
          },
        });
      }),
      http.put('/api/sdlcs/1/steps/10', async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: '10', sdlcId: '1', stepOrder: 1, name: 'Requirement analysis (updated)', kind: 'analysis',
            instructionMd: 'Understand the requirement', checklistJson: null, gatePolicyJson: null,
            required: true, timeoutSeconds: 600, retryBudget: 2,
          },
        });
      }),
    );

    const { container } = renderPage();
    expect(await screen.findByText('Transition fields workflow')).toBeInTheDocument();

    const editButton = container.querySelector('.ant-table-row button[aria-label="Edit step"]');
    expect(editButton).toBeTruthy();
    fireEvent.click(editButton!);

    const approvalSwitch = await screen.findByRole('switch', { name: 'Require human approval after completion' });
    expect(approvalSwitch).toHaveAttribute('aria-checked', String(!enabled));
    fireEvent.click(approvalSwitch);
    expect(approvalSwitch).toHaveAttribute('aria-checked', String(enabled));

    const okButton = await screen.findByRole('button', { name: /OK|确\s*定/ });
    fireEvent.click(okButton);

    await waitFor(() => expect(capturedBody).not.toBeNull());

    // Only the form-managed columns may travel; an explicit null/undefined for the
    // deprecated columns would make the server overwrite them instead of keeping them.
    expect(capturedBody!.name).toBe('Requirement analysis');
    expect(capturedBody!.timeoutSeconds).toBe(600);
    expect(capturedBody!.retryBudget).toBe(2);
    expect(JSON.parse(capturedBody!.gatePolicyJson as string)).toEqual(
      enabled ? { evidenceRequired: true, humanApprovalRequired: true } : { evidenceRequired: true },
    );
    expect(capturedBody!).not.toHaveProperty('humanApprovalRequired');
    for (const key of ['handlerRoleRef', 'statusOnEnterCode', 'onSuccess', 'onFail']) {
      expect(capturedBody!).not.toHaveProperty(key);
    }
  });

  it('keeps questions opt-in, removes the legacy question box, and explains where to configure them', async () => {
    const otherPolicy = { evidenceRequired: true, humanApprovalRequired: true };
    let policy = JSON.stringify(otherPolicy);
    const saved: Record<string, unknown>[] = [];
    server.use(
      http.get('/api/sdlcs/1', () => HttpResponse.json({
        success: true, data: { id: '1', name: 'Question configuration workflow', status: 'DRAFT', steps: [{
          id: '10', sdlcId: '1', stepOrder: 1, name: 'Requirement analysis', kind: 'analysis',
          instructionMd: 'Understand the requirement', gatePolicyJson: policy, required: true,
        }] },
      })),
      http.put('/api/sdlcs/1/steps/10', async ({ request }) => {
        const body = await request.json() as Record<string, unknown>;
        saved.push(body);
        policy = body.gatePolicyJson as string;
        return HttpResponse.json({ success: true, data: { id: '10' } });
      }),
    );
    const { container } = renderPage();
    await screen.findByText('Question configuration workflow');
    const edit = () => fireEvent.click(container.querySelector('.ant-table-row button[aria-label="Edit step"]')!);
    edit();
    const label = 'Ask the user when facts are unclear in this step';
    const questionLabel = 'Questions to ask (optional)';
    const toggle = await screen.findByRole('switch', { name: label });
    expect(screen.queryByRole('textbox', { name: questionLabel })).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByRole('textbox', { name: questionLabel })).not.toBeInTheDocument();
    expect(screen.getByLabelText('About asking the user')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /OK|确\s*定/ }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(JSON.parse(policy)).toEqual({ ...otherPolicy, askWhenUnclear: true });
    expect(saved[0]).not.toHaveProperty('askWhenUnclear');
    expect(saved[0]).not.toHaveProperty('askWhenUnclearGuidance');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    edit();
    await screen.findByRole('switch', { name: label });
    expect(screen.queryByRole('textbox', { name: questionLabel })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: label }));
    expect(screen.queryByRole('textbox', { name: questionLabel })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /OK|确\s*定/ }));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(JSON.parse(policy)).toEqual(otherPolicy);
  });

  it('lets users view checklist and gate policy content via popovers on an ENABLED SDLC', async () => {
    server.use(
      http.get('/api/sdlcs/1', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: '1', name: 'Viewable configuration workflow', description: '', status: 'ENABLED',
            workType: null, isDefault: 0, entryStepId: null, version: 1,
            gmtCreate: '2026-07-01',
            steps: [
              {
                id: '10', sdlcId: '1', stepOrder: 1, name: 'Self-test delivery', kind: 'test', instructionMd: 'Run tests and deliver',
                checklistJson: '["All relevant tests pass","Test logs saved to artifacts/output/evidence/",{"id":"optional","text":"Implementation branch check","allowNotApplicable":true,"notApplicableWhen":"Clarification only, no implementation"}]',
                gatePolicyJson: '{"evidenceRequired":true,"requiredArtifacts":"evidence/"}',
                required: true, timeoutSeconds: null, retryBudget: null,
              },
            ],
          },
        });
      }),
    );
    renderPage();
    expect(await screen.findByText('Viewable configuration workflow')).toBeInTheDocument();

    const tags = screen.getAllByText('Configured');
    expect(tags).toHaveLength(2);

    fireEvent.click(tags[0]);
    expect(await screen.findByText('• All relevant tests pass')).toBeInTheDocument();
    expect(screen.getByText('• Test logs saved to artifacts/output/evidence/')).toBeInTheDocument();
    expect(screen.getByText('Not applicable allowed: Clarification only, no implementation')).toBeInTheDocument();

    fireEvent.click(tags[1]);
    expect(await screen.findByText('evidenceRequired: true')).toBeInTheDocument();
    expect(screen.getByText('requiredArtifacts: evidence/')).toBeInTheDocument();
  });

  it('falls back to raw text in popovers when checklist or policy JSON is invalid', async () => {
    server.use(
      http.get('/api/sdlcs/1', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: '1', name: 'Invalid configuration workflow', description: '', status: 'DISABLED',
            workType: null, isDefault: 0, entryStepId: null, version: 1,
            gmtCreate: '2026-07-01',
            steps: [
              {
                id: '10', sdlcId: '1', stepOrder: 1, name: 'Malformed configuration step', kind: 'analysis', instructionMd: 'View configuration',
                checklistJson: 'not valid JSON',
                gatePolicyJson: '{bad json',
                required: true, timeoutSeconds: null, retryBudget: null,
              },
            ],
          },
        });
      }),
    );
    renderPage();
    expect(await screen.findByText('Invalid configuration workflow')).toBeInTheDocument();

    const tags = screen.getAllByText('Configured');
    fireEvent.click(tags[0]);
    expect(await screen.findByText('not valid JSON')).toBeInTheDocument();

    fireEvent.click(tags[1]);
    expect(await screen.findByText('{bad json')).toBeInTheDocument();
  });

  it('shows a help tooltip icon next to the retry budget field in the step edit modal', async () => {
    server.use(
      http.get('/api/sdlcs/1', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: '1', name: 'Tooltip workflow', description: '', status: 'DRAFT',
            workType: 'BUG', isDefault: 0, entryStepId: null, version: 1,
            gmtCreate: '2026-07-01',
            steps: [
              { id: '10', sdlcId: '1', stepOrder: 1, name: 'Requirement analysis', kind: 'analysis', instructionMd: 'Understand the requirement', checklistJson: null, gatePolicyJson: null, required: true, timeoutSeconds: null, retryBudget: null },
            ],
          },
        });
      }),
    );

    const { container } = renderPage();
    expect(await screen.findByText('Tooltip workflow')).toBeInTheDocument();

    const editButton = container.querySelector('.ant-table-row button[aria-label="Edit step"]');
    fireEvent.click(editButton!);

    const label = await screen.findByText('Suggested retry budget');
    const helpSpan = label.closest('span');
    expect(helpSpan).toBeTruthy();
    expect(helpSpan!.querySelector('.aw-stroke-icon')).toBeTruthy();
  });

  it('shows help explanations for checklist, policy and retry budget fields in the step modal', async () => {
    server.use(
      http.get('/api/sdlcs/1', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: '1', name: 'Help text workflow', description: '', status: 'DRAFT',
            workType: 'TASK', isDefault: 0, entryStepId: null, version: 1,
            gmtCreate: '2026-07-01', steps: [],
          },
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('Help text workflow')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Add step/ }));
    await screen.findAllByText('Checklist JSON');

    const helpIconOf = (labelText: string) => {
      const icon = screen.getAllByText(labelText)
        .map((el) => el.querySelector('.aw-stroke-icon'))
        .find(Boolean);
      expect(icon).toBeTruthy();
      return icon!;
    };

    fireEvent.mouseEnter(helpIconOf('Checklist JSON'));
    expect(await screen.findByText(/checklistRequired: true/)).toBeInTheDocument();
    expect(await screen.findByText(/Upgrade the Executor Runtime/)).toBeInTheDocument();
    expect(await screen.findByText(/Required items without this configuration must still pass/)).toBeInTheDocument();

    fireEvent.mouseEnter(helpIconOf('Entry/exit policy JSON'));
    expect((await screen.findAllByText(/requiredArtifacts/)).length).toBeGreaterThan(0);

    fireEvent.mouseEnter(helpIconOf('Suggested retry budget'));
    expect(await screen.findByText(/the Runtime Gate checks whether its output meets the requirements/)).toBeInTheDocument();
  });

  it('shows checklist and policy placeholders consistent with their tooltip examples', async () => {
    server.use(
      http.get('/api/sdlcs/1', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: '1', name: 'Placeholder workflow', description: '', status: 'DRAFT',
            workType: 'TASK', isDefault: 0, entryStepId: null, version: 1,
            gmtCreate: '2026-07-01', steps: [],
          },
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('Placeholder workflow')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Add step/ }));
    await screen.findAllByText('Checklist JSON');

    const checklistTextarea = screen.getByPlaceholderText(/"id": "tests-pass"/);
    expect(checklistTextarea).toHaveAttribute('placeholder', 'e.g. [{"id": "tests-pass", "text": "All relevant tests pass"}]');

    const policyTextarea = screen.getByPlaceholderText(/"evidenceRequired": true/);
    expect(policyTextarea).toHaveAttribute('placeholder', 'e.g. { "evidenceRequired": true, "requiredArtifacts": ["evidence/"] }');
  });
});

describe('RetryBudgetTooltipContent', () => {
  it('explains meaning, behavior, example, and recommended value', () => {
    render(<RetryBudgetTooltipContent />);
    expect(screen.getByText(/Meaning:/)).toBeInTheDocument();
    expect(screen.getByText(/the Runtime Gate checks whether its output meets the requirements/)).toBeInTheDocument();
    expect(screen.getByText(/0 or blank: a gate failure stops execution immediately/)).toBeInTheDocument();
    expect(screen.getByText(/up to N additional attempts/)).toBeInTheDocument();
    expect(screen.getByText(/Example:/)).toBeInTheDocument();
    expect(screen.getByText(/Suggested value:/)).toBeInTheDocument();
    expect(screen.getByText(/A value of 2–3 is usually enough/)).toBeInTheDocument();
  });
});

it('refreshes both open SDLC forms and existing errors without clearing raw drafts or pristine fields', async () => {
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  const id = '334208147726012416';
  const rawJson = '[{"id":"tests-pass","text":"<b>raw text</b>"}]';
  let body: unknown;
  server.use(http.get(`/api/sdlcs/${id}`, () => HttpResponse.json({ success: true, data: {
    id, name: '<em>workflow</em>', description: 'Raw description', status: 'DRAFT', workType: 'TASK', version: 3,
    steps: [{ id: '334208147726012417', sdlcId: id, stepOrder: 1, name: 'Raw step', kind: 'analysis', required: true, instructionMd: 'Raw execution text', checklistJson: rawJson, gatePolicyJson: '{bad json', timeoutSeconds: 600, retryBudget: 2 }],
  } })), http.put(`/api/sdlcs/${id}/steps/334208147726012417`, async ({ request }) => { body = await request.json(); return HttpResponse.json({ success: true, data: {} }); }));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RouterProvider router={createMemoryRouter([{ path: '/sdlcs/:id', element: <SdlcDetailPage /> }], { initialEntries: [`/sdlcs/${id}`] })} /></QueryClientProvider>);
  await screen.findByText('<em>workflow</em>');
  fireEvent.click(screen.getByRole('button', { name: /Edit information/ }));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: '' } });
  await screen.findByText('Enter a name');
  fireEvent.click(screen.getByRole('button', { name: 'Edit step' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Step name'), { target: { value: '' } });
  fireEvent.change(within(dialog).getByLabelText('Suggested timeout in seconds'), { target: { value: '' } });
  fireEvent.change(within(dialog).getByLabelText('Suggested retry budget'), { target: { value: '' } });
  await screen.findByText('Enter a step name');
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(await screen.findByText('Enter a step name')).toBeInTheDocument();
  expect(screen.getByText('Enter a name')).toBeInTheDocument();
  expect(screen.queryByText('Enter execution instructions')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Description')).toHaveValue('Raw description');
  expect(within(dialog).getByLabelText('Execution instructions')).toHaveValue('Raw execution text');
  expect(within(dialog).getByLabelText('Checklist JSON')).toHaveValue(rawJson);
  expect(within(dialog).getByLabelText('Entry/exit policy JSON')).toHaveValue('{bad json');
  expect(screen.getByLabelText('Step 1: Raw step')).toBeInTheDocument();
  expect(screen.getByText('1 step')).toBeInTheDocument();
  expect(screen.getAllByText('Analysis')).toHaveLength(2);
  fireEvent.change(within(dialog).getByLabelText('Step name'), { target: { value: '<i>draft</i>' } });
  fireEvent.click(within(dialog).getByRole('button', { name: /OK|Confirm/ }));
  expect(await screen.findByText('Enter a valid JSON object')).toBeInTheDocument();
  expect(body).toBeUndefined();
  fireEvent.change(within(dialog).getByLabelText('Entry/exit policy JSON'), { target: { value: '{"requiredArtifacts":["raw artifact"]}' } });
  fireEvent.click(within(dialog).getByRole('button', { name: /OK|Confirm/ }));
  await waitFor(() => expect(body).toEqual({ name: '<i>draft</i>', kind: 'analysis', required: true, instructionMd: 'Raw execution text', checklistJson: rawJson, gatePolicyJson: '{"requiredArtifacts":["raw artifact"]}', timeoutSeconds: null, retryBudget: null }));
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
});

it('uses the completion locale for a pending SDLC save', async () => {
  await i18n.changeLanguage('zh-CN');
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  let started = false;
  const success = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
  server.use(http.get('/api/sdlcs/1', () => HttpResponse.json({ success: true, data: { id: '1', name: 'Original name', status: 'DRAFT', steps: [] } })), http.put('/api/sdlcs/1', async () => { started = true; await pending; return HttpResponse.json({ success: true, data: {} }); }));
  renderPage();
  await screen.findByText('Original name');
  fireEvent.click(screen.getByRole('button', { name: /Edit information/ }));
  fireEvent.click(screen.getByRole('button', { name: /Save/ }));
  await waitFor(() => expect(started).toBe(true));
  await act(async () => { await i18n.changeLanguage('en-US'); });
  finish();
  await waitFor(() => expect(success).toHaveBeenCalledWith('Saved'));
  success.mockRestore();
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
});

afterEach(async () => { await i18n.changeLanguage('zh-CN'); });

it.each([
  ['zh-CN', 'Draft', 'Requirement', ['Analysis', 'Implementation', 'Test', 'Review', 'Artifact', 'Handoff', 'Cleanup'], '8 steps'],
  ['en-US', 'Draft', 'Requirement', ['Analysis', 'Implementation', 'Test', 'Review', 'Artifact', 'Handoff', 'Cleanup'], '8 steps'],
])('renders every known kind and prototype-like unknown values in %s', async (locale, status, workType, kinds, count) => {
  await i18n.changeLanguage(locale);
  const codes = ['analysis', 'implementation', 'test', 'review', 'artifact', 'handoff', 'cleanup', 'constructor'];
  server.use(http.get('/api/sdlcs/1', () => HttpResponse.json({ success: true, data: { id: '1', name: 'Raw workflow', workType: 'REQ', status: 'DRAFT', steps: codes.map((kind, i) => ({ id: String(i), stepOrder: i + 1, name: `raw-${i}`, kind, required: i !== 0, instructionMd: 'Raw execution instructions', timeoutSeconds: null, retryBudget: null })) } })));
  renderPage();
  await screen.findByText('Raw workflow');
  // The status tag appears once in the page header and once in the "Information" panel
  expect(screen.getAllByText(status)).toHaveLength(2);
  expect(screen.getByText(workType)).toBeInTheDocument();
  for (const kind of kinds) expect(screen.getByText(kind)).toBeInTheDocument();
  expect(screen.getByText('constructor')).toBeInTheDocument();
  expect(screen.getByText(count)).toBeInTheDocument();
  const first = screen.getByLabelText('Step 1: raw-0');
  fireEvent.mouseEnter(first);
  expect(await screen.findByText('Timeout: Not configured')).toBeInTheDocument();
  expect(screen.getByText('Required: No')).toBeInTheDocument();
});

it.each([[0, '0 steps'], [1, '1 step'], [3, '3 steps']])('renders a numeric overview plural with %s steps', async (count, expected) => {
  await i18n.changeLanguage('en-US');
  server.use(http.get('/api/sdlcs/1', () => HttpResponse.json({ success: true, data: { id: '1', name: 'Raw', workType: 'constructor', status: 'constructor', steps: Array.from({ length: count as number }, (_, i) => ({ id: String(i), stepOrder: i + 1, name: `step-${i}` })) } })));
  renderPage();
  await screen.findByText('Raw');
  expect(screen.getByText(expected)).toBeInTheDocument();
  // constructor: header status tag (unknown value verbatim) + "Information" panel status + table kind column
  expect(screen.getAllByText('constructor')).toHaveLength(3);
});

it('refreshes open checklist help and retry prose while retaining exact JSON examples', async () => {
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  server.use(http.get('/api/sdlcs/1', () => HttpResponse.json({ success: true, data: { id: '1', name: 'Raw', status: 'DRAFT', steps: [] } })));
  renderPage();
  await screen.findByText('Raw');
  fireEvent.click(screen.getByRole('button', { name: 'Add step' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Help for Checklist JSON' }), { key: 'Enter' });
  await screen.findByText(/Upgrade the Executor Runtime/);
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(await screen.findByText(/Upgrade the Executor Runtime before setting/)).toBeInTheDocument();
  expect(screen.getByText('[{"id":"code-tests","text":"Code tests pass","allowNotApplicable":true,"notApplicableWhen":"This round only clarified the requirement; no code implementation branch was entered"}]')).toBeInTheDocument();
  expect(within(dialog).getByLabelText('Checklist JSON')).toHaveAttribute('placeholder', 'e.g. [{"id": "tests-pass", "text": "All relevant tests pass"}]');
  expect(within(dialog).getByLabelText('Entry/exit policy JSON')).toHaveAttribute('placeholder', 'e.g. { "evidenceRequired": true, "requiredArtifacts": ["evidence/"] }');
  expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
  fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Help for Suggested retry budget' }), { key: ' ' });
  expect(await screen.findByText(/After a step finishes, the Runtime Gate checks/)).toBeInTheDocument();
});
