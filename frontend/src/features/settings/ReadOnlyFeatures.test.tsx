import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { WorkspaceDomain } from '@/shared/types/common';
import { ReadOnlyFeatures } from './ReadOnlyFeatures';

function Editor({ initial = [] }: { initial?: WorkspaceDomain[] }) {
  const [value, setValue] = useState(initial);
  return <><ReadOnlyFeatures value={value} onChange={setValue} id="permissions" /><output data-testid="value">{JSON.stringify(value)}</output></>;
}

describe('ReadOnlyFeatures', () => {
  const permission = (domain: string) => screen.getByRole('radiogroup', { name: `${domain} permission` });

  it('shows one category at a time and summarizes the read-only count per category', async () => {
    const user = userEvent.setup();
    render(<Editor initial={['SDLC']} />);
    expect(screen.getByRole('tab', { name: /^Delivery and collaboration/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /^Delivery and collaboration/ })).toHaveTextContent('0 read only · 8 read/write');
    expect(screen.getByRole('tabpanel', { name: 'Delivery and collaboration' })).toBeInTheDocument();
    expect(screen.getAllByRole('radiogroup')).toHaveLength(8);
    expect(screen.getByRole('tab', { name: /^Workflow and workspace configuration/ })).toHaveTextContent('1 read only');
    expect(screen.queryByRole('radiogroup', { name: 'SDLC workflows permission' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /^Workflow and workspace configuration/ }));
    expect(screen.getAllByRole('radiogroup')).toHaveLength(7);
    expect(within(permission('SDLC workflows')).getByRole('radio', { name: 'Read only' })).toBeChecked();
    expect(screen.getByTestId('value')).toHaveTextContent('["SDLC"]');
  });

  it('sets a whole category read-only and clears it again', async () => {
    const user = userEvent.setup();
    render(<Editor initial={['SDLC']} />);
    await user.click(screen.getByRole('tab', { name: /^Workflow and workspace configuration/ }));
    const bulk = screen.getByRole('checkbox', { name: 'All read only' });
    expect(bulk).toBePartiallyChecked();

    await user.click(bulk);
    expect(bulk).toBeChecked();
    expect(screen.getByRole('tab', { name: /^Workflow and workspace configuration/ })).toHaveTextContent('7 read only · 0 read/write');
    expect(screen.getByTestId('value')).toHaveTextContent(
      '["SDLC","TEMPLATE","STATEMACHINE","INTEGRATION","WORKSPACE","BACKUP","ENVIRONMENT"]',
    );

    await user.click(bulk);
    expect(bulk).not.toBeChecked();
    expect(screen.getByTestId('value')).toHaveTextContent('[]');
  });

  it('toggles one feature without touching other categories', async () => {
    const user = userEvent.setup();
    render(<Editor initial={['SDLC', 'AUDIT']} />);
    await user.click(screen.getByRole('tab', { name: /^Agents/ }));
    await user.click(within(permission('Agents · Agent management')).getByText('Read only', { selector: '.ant-segmented-item-label' }));
    expect(screen.getByTestId('value')).toHaveTextContent('["SDLC","AUDIT","AGENT"]');
    await user.click(within(permission('Agents · Agent management')).getByText('Read/write', { selector: '.ant-segmented-item-label' }));
    expect(screen.getByTestId('value')).toHaveTextContent('["SDLC","AUDIT"]');
    expect(screen.getByRole('tab', { name: /^Data insights and audit/ })).toHaveTextContent('1 read only');
  });

  it('renders the advanced category with its short label and hint', async () => {
    const user = userEvent.setup();
    render(<Editor />);
    const advanced = screen.getByRole('tab', { name: /^Other features/ });
    await user.click(advanced);
    const panel = screen.getByRole('tabpanel', { name: 'Other features' });
    expect(within(panel).getByText(/no standard menu entry/)).toBeInTheDocument();
    expect(within(panel).getAllByRole('radiogroup')).toHaveLength(4);
  });

  it('disables every control in view mode', async () => {
    const user = userEvent.setup();
    render(<ReadOnlyFeatures value={['SDLC']} disabled />);
    await user.click(screen.getByRole('tab', { name: /^Workflow and workspace configuration/ }));
    for (const control of screen.getAllByRole('radio')) expect(control).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'All read only' })).toBeDisabled();
  });
});
