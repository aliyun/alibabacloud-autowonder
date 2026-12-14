import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PageHead } from './PageHead';
import { Toolbar } from './Toolbar';
import { TableCard, TableFooter } from './TableCard';
import { PageFrame } from './PageFrame';
import { SectionCard } from './SectionCard';
import { StatCard } from './StatCard';
import { SplitPage } from './SplitPage';
import { PlatformShell } from './PlatformShell';

describe('PageHead', () => {
  it('renders title, description and actions in the prototype three-part layout', () => {
    render(
      <PageHead
        title="Work items"
        description="128 work items in total"
        actions={<button type="button">New work item</button>}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Work items' })).toHaveClass('aw-page-title');
    expect(screen.getByText('128 work items in total')).toHaveClass('aw-page-desc');
    expect(screen.getByText('128 work items in total').parentElement).toHaveClass('aw-page-head-copy');
    expect(screen.getByRole('button', { name: 'New work item' }).parentElement).toHaveClass('aw-page-actions');
  });

  it('omits the description and actions wrappers when not provided', () => {
    render(<PageHead title="Overview" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
    expect(document.querySelector('.aw-page-desc')).toBeNull();
    expect(document.querySelector('.aw-page-actions')).toBeNull();
  });
});

describe('Toolbar', () => {
  it('places a flexible gap between left filters and right actions', () => {
    const { container } = render(
      <Toolbar
        left={<input aria-label="Search" />}
        right={<button type="button">Advanced filters</button>}
      />,
    );
    const bar = container.firstChild as HTMLElement;
    expect(bar).toHaveClass('aw-toolbar');
    expect(bar.querySelector('.aw-toolbar-gap')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Advanced filters' })).toBeInTheDocument();
  });

  it('renders no gap spacer when only the left side is given', () => {
    const { container } = render(<Toolbar left={<input aria-label="Search" />} />);
    expect((container.firstChild as HTMLElement).querySelector('.aw-toolbar-gap')).toBeNull();
  });
});

describe('TableCard', () => {
  it('wraps table content in a flush card body and keeps the footer outside it', () => {
    render(
      <TableCard footer={<div className="aw-table-footer">footer</div>}>
        <table>
          <tbody>
            <tr><td>row</td></tr>
          </tbody>
        </table>
      </TableCard>,
    );
    expect(document.querySelector('.aw-table-card')).not.toBeNull();
    const body = document.querySelector('.aw-card-body') as HTMLElement;
    expect(body).toHaveClass('aw-card-body-flush');
    expect(body).toContainElement(screen.getByText('row'));
    expect(body).not.toContainElement(screen.getByText('footer'));
  });

  it('flush variant renders without the bordered card frame for in-frame list tables', () => {
    render(
      <TableCard flush footer={<div className="aw-table-footer">footer</div>}>
        <table>
          <tbody>
            <tr><td>row</td></tr>
          </tbody>
        </table>
      </TableCard>,
    );
    const card = document.querySelector('.aw-table-card') as HTMLElement;
    expect(card).toHaveClass('aw-table-card--flush');
    expect(card).not.toHaveClass('aw-card');
    expect(document.querySelector('.aw-card-body')).toBeNull();
    expect(card).toContainElement(screen.getByText('footer'));
  });
});

describe('TableFooter', () => {
  it('renders the localized total and a small pager that reports page changes', async () => {
    const onPageChange = vi.fn();
    render(
      <TableFooter total={128} page={1} pageSize={10} onPageChange={onPageChange} />,
    );
    expect(screen.getByText('128 items')).toBeInTheDocument();
    await userEvent.click(screen.getByTitle('2'));
    expect(onPageChange).toHaveBeenCalledWith(2, 10);
  });
});

describe('PageFrame', () => {
  it('renders a page-level content frame section', () => {
    render(<PageFrame><div>Content</div></PageFrame>);
    const frame = document.querySelector('.aw-content-frame') as HTMLElement;
    expect(frame.tagName).toBe('SECTION');
    expect(frame).toContainElement(screen.getByText('Content'));
  });
});

describe('SectionCard', () => {
  it('renders header with title and extra, plus a padded body by default', () => {
    render(
      <SectionCard title="Key insights" extra={<button type="button">Export</button>}>
        <div>body</div>
      </SectionCard>,
    );
    expect(screen.getByText('Key insights')).toHaveClass('aw-card-title');
    expect(screen.getByRole('button', { name: 'Export' }).parentElement).toHaveClass('aw-card-extra');
    expect(screen.getByText('Key insights').closest('.aw-card-head')).not.toBeNull();
    expect(screen.getByText('body').parentElement).not.toHaveClass('aw-card-body-flush');
  });

  it('drops the header entirely when no title is given and supports flush bodies', () => {
    render(<SectionCard flush><div>flushbody</div></SectionCard>);
    expect(document.querySelector('.aw-card-head')).toBeNull();
    expect(screen.getByText('flushbody').parentElement).toHaveClass('aw-card-body-flush');
  });
});

describe('StatCard', () => {
  it('renders the value and unit above the label, then the optional foot line', () => {
    render(<StatCard label="Created this week" value={128} unit="items" foot={<span>Daily average 18</span>} />);
    const label = screen.getByText('Created this week');
    expect(label).toHaveClass('aw-stat-label');
    const value = screen.getByText('128');
    expect(value).toHaveClass('aw-stat-value');
    expect(value.parentElement?.firstElementChild).toBe(value);
    expect(value.nextElementSibling).toBe(label);
    expect(screen.getByText('items')).toHaveClass('aw-stat-unit');
    expect(screen.getByText('Daily average 18').parentElement).toHaveClass('aw-stat-foot');
    expect(label.nextElementSibling).toHaveClass('aw-stat-foot');
  });

  it('retains zero and ReactNode values without adding absent unit or foot wrappers', () => {
    const { container } = render(<StatCard label="Pending decision" value={<span>0</span>} />);
    const value = container.querySelector('.aw-stat-value');
    expect(value).toHaveTextContent('0');
    expect(value?.nextElementSibling).toHaveTextContent('Pending decision');
    expect(container.querySelector('.aw-stat-unit')).toBeNull();
    expect(container.querySelector('.aw-stat-foot')).toBeNull();
  });
});

describe('SplitPage', () => {
  it('renders a fluid main column and a 380px aside stack', () => {
    render(
      <SplitPage aside={<div>Right column</div>}>
        <div>Main column</div>
      </SplitPage>,
    );
    const main = screen.getByText('Main column').parentElement as HTMLElement;
    expect(main).toHaveClass('aw-split-main');
    const aside = screen.getByText('Right column').parentElement as HTMLElement;
    expect(aside.tagName).toBe('ASIDE');
    expect(aside).toHaveClass('aw-split-aside');
  });

  it('omits the aside column when not provided', () => {
    render(<SplitPage><div>Main column</div></SplitPage>);
    expect(document.querySelector('.aw-split-aside')).toBeNull();
  });
});

describe('PlatformShell', () => {
  it('renders the top bar slot and a centered main column', () => {
    render(
      <PlatformShell topbar={<div>Top bar</div>}>
        <div>Platform content</div>
      </PlatformShell>,
    );
    expect(document.querySelector('.aw-platform-shell')).not.toBeNull();
    const main = screen.getByRole('main');
    expect(main).toHaveClass('ws-wrap');
    expect(main).toContainElement(screen.getByText('Platform content'));
    expect(screen.getByText('Top bar')).toBeInTheDocument();
  });
});
