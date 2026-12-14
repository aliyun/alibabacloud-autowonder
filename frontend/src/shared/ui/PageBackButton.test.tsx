import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PageBackButton } from './PageBackButton';

describe('PageBackButton', () => {
  it.each([true, false])('navigates to its explicit parent with compact=%s', async (compact) => {
    render(<MemoryRouter initialEntries={['/detail']}><Routes>
      <Route path="/detail" element={<PageBackButton to="/list" label="Back to list" compact={compact} />} />
      <Route path="/list" element={<h1>List page</h1>} />
    </Routes></MemoryRouter>);
    const button = screen.getByRole('button', { name: 'Back to list' });
    expect(button).toHaveClass('ant-btn-default');
    if (compact) expect(button).not.toHaveTextContent('Back to list');
    else expect(button).toHaveTextContent('Back to list');
    await userEvent.click(button);
    expect(await screen.findByRole('heading', { name: 'List page' })).toBeInTheDocument();
  });
});
