import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { WorkitemContent } from './WorkitemContent';

vi.mock('@/shared/auth/useAccessCommand', () => ({
  useAccessCommand: () => (_mode: string, _label: string, action: () => void) => action(),
}));

describe('WorkitemContent duplicate checks', () => {
  it('checks the edited title and excludes the current workitem', async () => {
    let requestBody: Record<string, unknown> | null = null;
    server.use(
      http.post('/api/workitems/duplicate-checks', async ({ request }) => {
        requestBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({
          success: true,
          code: '0',
          message: '',
          traceId: 'trace-dup-edit',
          data: {
            checkId: null,
            title: 'Taken title',
            exactMatches: [{
              id: 91,
              title: 'Taken title',
              statusName: 'New',
              statusCategory: 'NEW',
              url: 'https://aw.example.com/workitems/91',
              matchType: 'EXACT_TITLE',
            }],
            exactTotal: 1,
            exactTruncated: false,
            intentEnabled: false,
            intentStatus: null,
            intentMatches: [],
            intentPartial: false,
          },
        });
      }),
    );

    render(<WorkitemContent title="Original title" contentMd="body" workitemId={55} />);

    await userEvent.click(screen.getByRole('button', { name: /Edit/ }));
    const titleInput = screen.getByLabelText('Work item title');
    await userEvent.clear(titleInput);
    await userEvent.type(titleInput, 'Taken title');
    await userEvent.tab();

    await waitFor(() => expect(screen.getByText('Possible duplicate work items')).toBeInTheDocument());
    expect(requestBody).toMatchObject({ title: 'Taken title', excludeWorkitemId: 55 });
    // Edit mode is preserved; the reminder does not block saving.
    expect(screen.getByRole('button', { name: /Save/ })).toBeInTheDocument();
  });

  it('does not check while not editing', async () => {
    let calls = 0;
    server.use(
      http.post('/api/workitems/duplicate-checks', () => {
        calls += 1;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            checkId: null, title: '', exactMatches: [], exactTotal: 0, exactTruncated: false,
            intentEnabled: false, intentStatus: null, intentMatches: [], intentPartial: false,
          },
        });
      }),
    );

    render(<WorkitemContent title="Original title" contentMd="body" workitemId={55} />);

    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(calls).toBe(0);
  });
});
