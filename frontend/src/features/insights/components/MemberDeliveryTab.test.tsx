import { beforeEach, describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import dayjs from 'dayjs';
import { server } from '@/test/mocks/server';
import { MemberDeliveryTab } from './MemberDeliveryTab';

const report = {
  summary: { created: 5, total: 10, completed: 6, inProgress: 2, notStarted: 1, pendingDecision: 1, requirements: 3 },
  members: [
    { memberId: 1, memberName: 'Member A', created: 3, total: 5, completed: 3, inProgress: 1, notStarted: 1, pendingDecision: 0, requirements: 2 },
    { memberId: 2, memberName: 'Member B', created: 2, total: 5, completed: 1, inProgress: 2, notStarted: 0, pendingDecision: 2, requirements: 1 },
  ],
};
const defectSummary = { created: 2, total: 4, completed: 1, inProgress: 2, notStarted: 1, pendingDecision: 0, requirements: 0 };

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemberDeliveryTab /></QueryClientProvider>);
}

function names(container: HTMLElement) {
  return [...container.querySelectorAll('tbody tr.ant-table-row')].map(row => row.querySelector('td')?.textContent);
}

function cardValues(container: HTMLElement) {
  return [...container.querySelectorAll('.ant-statistic-content-value')].map(node => node.textContent);
}

// antd Segmented sets pointer-events:none on the radio input, so real clicks land on the label.
async function chooseWorkType(label: string) {
  await userEvent.click(screen.getByText(label, { selector: '.ant-segmented-item-label' }));
}

function shanghaiToday() {
  return dayjs(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
}

beforeEach(() => { localStorage.clear(); });

describe('MemberDeliveryTab', () => {
  it('defaults to the last thirty days including today and drops the week button and legacy metric switch', async () => {
    const requests: URL[] = [];
    server.use(http.get('/api/insights/member-delivery', ({ request }) => {
      requests.push(new URL(request.url));
      return HttpResponse.json({ success: true, data: report });
    }));
    const { container } = renderTab();
    expect(await screen.findByText('Member A')).toBeInTheDocument();
    const today = shanghaiToday();
    expect(requests[0].searchParams.get('end_date')).toBe(today.format('YYYY-MM-DD'));
    expect(requests[0].searchParams.get('start_date')).toBe(today.subtract(29, 'day').format('YYYY-MM-DD'));
    expect(requests[0].searchParams.has('work_type')).toBe(false);
    expect(screen.queryByRole('button', { name: 'This week' })).not.toBeInTheDocument();
    expect(screen.queryByText('Total requirements delivered this week')).not.toBeInTheDocument();
    for (const label of ['All work items', 'Requirements', 'Defects', 'Tasks']) {
      expect(screen.getByRole('radio', { name: label })).toBeInTheDocument();
    }
    expect(screen.getByRole('radio', { name: 'All work items' })).toBeChecked();
    expect(container.querySelectorAll('.ant-statistic')).toHaveLength(4);
    expect(screen.getByText('Selected period · Created')).toBeInTheDocument();
    expect(screen.getByText('Selected period · Completed')).toBeInTheDocument();
    expect(screen.getByText('Selected period · In progress')).toBeInTheDocument();
    expect(screen.getByText('Selected period · Total tasks')).toBeInTheDocument();
    expect(cardValues(container)).toEqual(['5', '6', '2', '10']);
    expect(screen.getByText('Reporting period · applies to the whole page (global)')).toBeInTheDocument();
    expect(screen.getByText('Work item type: All work items · applies to this section only')).toBeInTheDocument();
    expect(screen.getByText('This section uses the global reporting period above')).toBeInTheDocument();
    expect(screen.getByText('The work item type filter applies only to these four statistics, not the member task analysis table below')).toBeInTheDocument();
    expect(screen.getByText('Created and total tasks both exclude CANCELED items')).toBeInTheDocument();
  });

  it('renders seven columns and toggles numeric column sorting', async () => {
    server.use(http.get('/api/insights/member-delivery', () => HttpResponse.json({ success: true, data: report })));
    const { container } = renderTab();
    await screen.findByText('Member A');
    expect([...container.querySelectorAll('thead th')].map(th => th.textContent)).toEqual(['Project member', 'Completed (tasks)', 'In progress', 'Not started', 'Pending decision/review', 'Total tasks', 'Requirements delivered']);
    expect(names(container)).toEqual(['Member A', 'Member B']);
    const header = (name: string) => screen.getByRole('columnheader', { name });
    await userEvent.click(header('In progress'));
    expect(names(container)).toEqual(['Member A', 'Member B']);
    await userEvent.click(header('In progress'));
    expect(names(container)).toEqual(['Member B', 'Member A']);
    await userEvent.click(header('Not started'));
    expect(names(container)).toEqual(['Member B', 'Member A']);
  });

  it('keeps the completed bar and normalizes it to the filtered maximum', async () => {
    server.use(http.get('/api/insights/member-delivery', () => HttpResponse.json({ success: true, data: report })));
    const { container } = renderTab();
    await screen.findByText('Member A');
    const widths = () => [...container.querySelectorAll('tbody .insight-member-bar')].map(bar => (bar.querySelector('i') as HTMLElement).style.width);
    const firstRow = container.querySelector('tbody tr.ant-table-row') as HTMLElement;
    expect(firstRow.children[1].querySelector('.insight-member-bar')).not.toBeNull();
    expect(widths()[0]).toBe('100%');
    expect(parseFloat(widths()[1])).toBeCloseTo(33.33, 1);
    expect(screen.getByRole('img', { name: 'Completed: 3 tasks; current maximum: 3 tasks' })).toBeInTheDocument();
    await userEvent.type(screen.getByPlaceholderText('Search project members'), 'Member B');
    expect(names(container)).toEqual(['Member B']);
    expect(parseFloat(widths()[0])).toBeCloseTo(100, 5);
    // zh-CN (the default test locale) only defines the _other plural category, so one renders as "1 tasks".
    expect(screen.getByRole('img', { name: 'Completed: 1 tasks; current maximum: 1 tasks' })).toBeInTheDocument();
  });

  it('refreshes only the four statistics and flashes their values when the work type changes', async () => {
    const requests: URL[] = [];
    server.use(http.get('/api/insights/member-delivery', ({ request }) => {
      const url = new URL(request.url);
      requests.push(url);
      return HttpResponse.json({ success: true, data: { ...report, summary: url.searchParams.get('work_type') === 'BUG' ? defectSummary : report.summary } });
    }));
    const { container } = renderTab();
    await screen.findByText('Member A');
    const table = container.querySelector('table');
    const before = names(container);
    await chooseWorkType('Defects');
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1].searchParams.get('work_type')).toBe('BUG');
    await waitFor(() => expect(cardValues(container)).toEqual(['2', '1', '2', '4']));
    // The type filter only narrows the statistics area: neither the table node nor its data remounts.
    expect(container.querySelector('table')).toBe(table);
    expect(names(container)).toEqual(before);
    expect(screen.getByText('Work item type: Defects · applies to this section only')).toBeInTheDocument();
    await waitFor(() => expect(container.querySelector('.insight-flash.is-flash')).not.toBeNull());
  });

  it('restores the persisted work type after a remount', async () => {
    const requests: URL[] = [];
    server.use(http.get('/api/insights/member-delivery', ({ request }) => {
      requests.push(new URL(request.url));
      return HttpResponse.json({ success: true, data: report });
    }));
    const first = renderTab();
    await screen.findByText('Member A');
    await chooseWorkType('Tasks');
    await waitFor(() => expect(requests.at(-1)?.searchParams.get('work_type')).toBe('TASK'));
    const key = 'aw:insights:v1:anonymous:none:delivery.workType';
    expect(localStorage.getItem(key)).toBe('"TASK"');
    first.unmount();
    requests.length = 0;
    renderTab();
    await screen.findByText('Member A');
    await waitFor(() => expect(requests[0].searchParams.get('work_type')).toBe('TASK'));
    expect(screen.getByRole('radio', { name: 'Tasks' })).toBeChecked();
  });
});
