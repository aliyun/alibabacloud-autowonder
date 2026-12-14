import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ElicitationField } from './ElicitationField';
import { OTHER_SENTINEL } from './elicitationAnswer';

import type { ElicitationField as F } from './schemaForm';

const selectField: F = {
  name: 'q0', label: 'Tech stack', control: 'select', required: true,
  options: [{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }],
};
const multiField: F = {
  name: 'q1', label: 'Deliverables', control: 'multiselect', required: true,
  options: [{ value: 'C', label: 'C' }, { value: 'D', label: 'D' }],
};
const textField: F = { name: 'q2', label: 'Notes', control: 'text', required: false };

const noop = () => {};

describe('ElicitationField', () => {
  it('single-select renders the real options + "Other ideas" at the end', () => {
    render(<ElicitationField field={selectField} value={undefined} otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    expect(screen.getByTestId('elicitation-option-q0-0')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-option-q0-other')).toBeInTheDocument();
    expect(screen.getByText('Other ideas')).toBeInTheDocument();
  });

  it('selecting "Other ideas" expands the inline input', () => {
    render(<ElicitationField field={selectField} value={OTHER_SENTINEL} otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    const input = screen.getByTestId('elicitation-other-input-q0');
    expect(input).toBeInTheDocument();
    expect(input).toHaveAttribute('placeholder', 'Enter your other ideas');
  });

  it('does not render the inline input when "Other ideas" is not selected', () => {
    render(<ElicitationField field={selectField} value="A" otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    expect(screen.queryByTestId('elicitation-other-input-q0')).toBeNull();
  });

  it('clicking a real single-select option calls onValueChange + onPickOption', () => {
    const onValueChange = vi.fn();
    const onPickOption = vi.fn();
    render(<ElicitationField field={selectField} value={undefined} otherText="" onValueChange={onValueChange} onOtherTextChange={noop} onPickOption={onPickOption} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-1'));
    expect(onValueChange).toHaveBeenCalledWith('B');
    expect(onPickOption).toHaveBeenCalledWith('B');
  });

  it('clicking "Other ideas" calls onValueChange(OTHER) without firing onPickOption', () => {
    const onValueChange = vi.fn();
    const onPickOption = vi.fn();
    render(<ElicitationField field={selectField} value={undefined} otherText="" onValueChange={onValueChange} onOtherTextChange={noop} onPickOption={onPickOption} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-other'));
    expect(onValueChange).toHaveBeenCalledWith(OTHER_SENTINEL);
    expect(onPickOption).not.toHaveBeenCalled();
  });

  it('multiselect: checking "Other ideas" adds it to the array', () => {
    const onValueChange = vi.fn();
    render(<ElicitationField field={multiField} value={['C']} otherText="" onValueChange={onValueChange} onOtherTextChange={noop} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q1-other'));
    expect(onValueChange).toHaveBeenCalledWith(['C', OTHER_SENTINEL]);
  });

  it('multiselect: the inline input expands after checking "Other ideas"', () => {
    render(<ElicitationField field={multiField} value={['C', OTHER_SENTINEL]} otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    expect(screen.getByTestId('elicitation-other-input-q1')).toBeInTheDocument();
  });

  it('free text has no "Other ideas"', () => {
    render(<ElicitationField field={textField} value="" otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    expect(screen.getByTestId('elicitation-field-q2')).toBeInTheDocument();
    expect(screen.queryByTestId('elicitation-option-q2-other')).toBeNull();
  });

  it('boolean renders a switch; toggling calls onValueChange', () => {
    const onValueChange = vi.fn();
    const boolField: F = { name: 'b', label: 'Switch', control: 'boolean', required: false };
    render(<ElicitationField field={boolField} value={false} otherText="" onValueChange={onValueChange} onOtherTextChange={noop} />);
    fireEvent.click(screen.getByTestId('elicitation-field-b'));
    expect(onValueChange).toHaveBeenCalledWith(true);
  });

  it('number renders a number input', () => {
    const numField: F = { name: 'n', label: 'Quantity', control: 'number', required: false };
    render(<ElicitationField field={numField} value={5} otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    expect(screen.getByTestId('elicitation-field-n')).toBeInTheDocument();
  });

  it('JSON falls back to a textarea with a collapsible original schema', () => {
    const jsonField: F = { name: 'j', label: 'Extension', control: 'json', required: false, rawSchema: { anyOf: [{ type: 'object' }] } };
    render(<ElicitationField field={jsonField} value="" otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    expect(screen.getByTestId('elicitation-field-j')).toBeInTheDocument();
    expect(screen.getByText('Original schema')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-raw-schema-j').textContent).toContain('anyOf');
  });

  it('a non-empty error renders red text', () => {
    render(<ElicitationField field={selectField} value={undefined} otherText="" error="Please fill in “Tech stack”." onValueChange={noop} onOtherTextChange={noop} />);
    expect(screen.getByTestId('elicitation-error-q0')).toHaveTextContent('Please fill in “Tech stack”.');
  });

  // After selecting "Other ideas" the inline input must auto-focus (the browser then scrolls it into view), otherwise the user has to scroll down manually to find it.
  it('single-select: the inline input focuses after clicking "Other ideas"', () => {
    const { rerender } = render(<ElicitationField field={selectField} value={undefined} otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    rerender(<ElicitationField field={selectField} value={OTHER_SENTINEL} otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    expect(screen.getByTestId('elicitation-other-input-q0')).toHaveFocus();
  });

  it('multiselect: the inline input focuses after checking "Other ideas"', () => {
    const { rerender } = render(<ElicitationField field={multiField} value={[]} otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    rerender(<ElicitationField field={multiField} value={[OTHER_SENTINEL]} otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    expect(screen.getByTestId('elicitation-other-input-q1')).toHaveFocus();
  });

  // Revisiting (switching back to a question whose OTHER is already selected) is "selected on mount" and must not steal focus from the just-clicked step-dot button.
  it('does not auto-focus when "Other ideas" is already selected on mount', () => {
    render(<ElicitationField field={selectField} value={OTHER_SENTINEL} otherText="Existing content" onValueChange={noop} onOtherTextChange={noop} />);
    expect(screen.getByTestId('elicitation-other-input-q0')).not.toHaveFocus();
  });

  // "Other ideas" uses the same option block as real options, distinguished only by the other modifier class; the dashed border comes from clarification.css.
  it('single-select option blocks: real items aw-cl-opt, "Other ideas" adds other', () => {
    render(<ElicitationField field={selectField} value={undefined} otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    expect(screen.getByTestId('elicitation-option-q0-0').closest('label')).toHaveClass('aw-cl-opt');
    expect(screen.getByTestId('elicitation-option-q0-0').closest('label')).not.toHaveClass('other');
    expect(screen.getByTestId('elicitation-option-q0-other').closest('label')).toHaveClass('aw-cl-opt', 'other');
    expect(screen.getByTestId('elicitation-option-q0-other').closest('.aw-cl-opts')).not.toBeNull();
    const html = renderToStaticMarkup(<ElicitationField field={selectField} value={undefined} otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    expect(html).not.toContain('border-style');
  });

  it('multiselect option blocks: real items aw-cl-opt, "Other ideas" adds other', () => {
    render(<ElicitationField field={multiField} value={[]} otherText="" onValueChange={noop} onOtherTextChange={noop} />);
    expect(screen.getByTestId('elicitation-option-q1-0').closest('label')).toHaveClass('aw-cl-opt');
    expect(screen.getByTestId('elicitation-option-q1-other').closest('label')).toHaveClass('aw-cl-opt', 'other');
    expect(screen.getByTestId('elicitation-option-q1-other').closest('.aw-cl-opts')).not.toBeNull();
  });

  it('option hints, the inline input and error text use the prototype structure classes', () => {
    const hinted: F = { ...selectField, options: [{ value: 'A', label: 'A', hint: 'Recommended' }] };
    render(<ElicitationField field={hinted} value={OTHER_SENTINEL} otherText="" error="Please fill in" onValueChange={noop} onOtherTextChange={noop} />);
    expect(screen.getByText('Recommended')).toHaveClass('h');
    expect(screen.getByTestId('elicitation-other-input-q0').closest('.aw-cl-other-input')).not.toBeNull();
    expect(screen.getByTestId('elicitation-error-q0')).toHaveClass('aw-cl-q-err');
  });
});
