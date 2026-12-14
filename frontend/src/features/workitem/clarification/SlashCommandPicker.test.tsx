import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  SlashCommandPicker,
  slashCommandQuery,
  filterSlashCommands,
} from './SlashCommandPicker';
import type { AcpSlashCommand } from './types';

const commands: AcpSlashCommand[] = [
  { name: 'quest', description: 'Generate requirement questionnaire', input: { hint: '<topic>' } },
  { name: 'query', description: 'Query context' },
  { name: 'commit', description: 'Commit changes', input: null },
];

describe('slashCommandQuery', () => {
  // F20: without a / prefix it must not enter completion mode, otherwise normal typing would be hijacked.
  it('only activates while the whole input is an unfinished slash token', () => {
    expect(slashCommandQuery('/')).toBe('');
    expect(slashCommandQuery('/qu')).toBe('qu');
    expect(slashCommandQuery('')).toBeNull();
    expect(slashCommandQuery('hello')).toBeNull();
    expect(slashCommandQuery('please use /quest')).toBeNull();
    // A typed space means the command is already chosen and what follows are arguments; no more completion
    expect(slashCommandQuery('/quest ')).toBeNull();
    expect(slashCommandQuery('/quest login')).toBeNull();
    expect(slashCommandQuery('/quest\n')).toBeNull();
  });
});

describe('filterSlashCommands', () => {
  it('matches by case-insensitive name prefix', () => {
    expect(filterSlashCommands(commands, 'qu').map((c) => c.name)).toEqual(['quest', 'query']);
    expect(filterSlashCommands(commands, 'QUE').map((c) => c.name)).toEqual(['quest', 'query']);
    expect(filterSlashCommands(commands, '').map((c) => c.name)).toEqual(['quest', 'query', 'commit']);
    expect(filterSlashCommands(commands, 'zzz')).toEqual([]);
  });
});

describe('SlashCommandPicker', () => {
  // F18: candidates must lay out name / description / hint so the user knows what to fill in.
  it('lists matching commands with description and input hint', () => {
    render(<SlashCommandPicker commands={commands} query="qu" onSelect={vi.fn()} />);

    expect(screen.getByTestId('slash-command-picker')).toBeInTheDocument();
    expect(screen.getByText('/quest')).toBeInTheDocument();
    expect(screen.getByText('Generate requirement questionnaire')).toBeInTheDocument();
    expect(screen.getByText('<topic>')).toBeInTheDocument();
    expect(screen.getByText('/query')).toBeInTheDocument();
    expect(screen.queryByText('/commit')).toBeNull();
  });

  // F19: ACP has no invoke method; picking a command just fills `/name ` into the input as plain text.
  it('hands the picked command back to the caller', () => {
    const onSelect = vi.fn();
    render(<SlashCommandPicker commands={commands} query="" onSelect={onSelect} />);

    fireEvent.click(screen.getByTestId('slash-command-quest'));

    expect(onSelect).toHaveBeenCalledWith(commands[0]);
  });

  it('can be picked with the keyboard as well as the mouse', () => {
    const onSelect = vi.fn();
    render(<SlashCommandPicker commands={commands} query="" onSelect={onSelect} />);

    fireEvent.keyDown(screen.getByTestId('slash-command-query'), { key: 'ArrowDown' });
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByTestId('slash-command-query'), { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith(commands[1]);
  });

  it('omits the description line for a command that has none', () => {
    render(
      <SlashCommandPicker
        commands={[{ name: 'bare' }]}
        query=""
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByTestId('slash-command-bare').textContent).toBe('/bare');
  });

  // F20: if the executor did not emit acp_commands there are no candidates, and / must not pop up an empty overlay.
  it('renders nothing without commands, without a query, or without matches', () => {
    const empty = render(<SlashCommandPicker commands={[]} query="" onSelect={vi.fn()} />);
    expect(empty.container.textContent).toBe('');
    empty.unmount();

    const inactive = render(<SlashCommandPicker commands={commands} query={null} onSelect={vi.fn()} />);
    expect(inactive.container.textContent).toBe('');
    inactive.unmount();

    const noMatch = render(<SlashCommandPicker commands={commands} query="zzz" onSelect={vi.fn()} />);
    expect(noMatch.container.textContent).toBe('');
  });
});
