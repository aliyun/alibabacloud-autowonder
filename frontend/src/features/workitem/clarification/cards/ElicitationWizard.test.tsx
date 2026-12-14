import { i18n } from '@/shared/i18n';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ElicitationWizard } from './ElicitationWizard';

const schema = {
  type: 'object',
  properties: {
    q0: { type: 'string', title: '<b>Tech stack</b>', oneOf: [{ const: 'A', title: 'A' }, { const: 'B', title: 'B' }] },
    q1: { type: 'array', title: 'Deliverables', items: { anyOf: [{ const: 'C', title: 'C' }] } },
    q2: { type: 'string', title: 'Notes' },
  },
  required: ['q0', 'q1'],
};
const next = () => screen.getByTestId('elicitation-next-r1');
const prev = () => screen.getByTestId('elicitation-prev-r1');
const stepDot = (i: number) => screen.getByTestId(`elicitation-step-r1-${i}`);
const advance = () => act(() => { vi.advanceTimersByTime(320); });
/** Quiet period for the primary button after stepping into the last question (400ms); only afterwards is a real submit allowed. */
const settle = () => act(() => { vi.advanceTimersByTime(420); });
const submitBtn = () => screen.getByTestId('elicitation-submit-r1');
const clickSubmit = () => fireEvent.click(submitBtn());

describe('ElicitationWizard', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('shows one question at a time, with count and step dots', () => {
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={vi.fn()} />);
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 1/3');
    expect(screen.getByTestId('elicitation-option-q0-0')).toBeInTheDocument();
    expect(screen.queryByTestId('elicitation-field-q2')).toBeNull();
    expect(stepDot(0)).toBeInTheDocument();
    expect(stepDot(2)).toBeInTheDocument();
  });

  it('renders the question message as the visible heading', () => {
    render(<ElicitationWizard requestId="r1" message="Please confirm the following points" schema={schema} onReply={vi.fn()} />);
    expect(screen.getByText('Please confirm the following points')).toBeInTheDocument();
  });

  it('auto-advances to the next question after a single-select choice', () => {
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={vi.fn()} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-0'));
    advance();
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 2/3');
  });

  it('multiselect advances via "Next question"; previous question returns with answers kept', () => {
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={vi.fn()} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-0'));
    advance();
    fireEvent.click(screen.getByTestId('elicitation-option-q1-0'));
    fireEvent.click(next());
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 3/3');
    fireEvent.click(prev());
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 2/3');
    expect(screen.getByTestId('elicitation-option-q1-0')).toBeInTheDocument();
  });

  it('step dots can jump back to any question', () => {
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={vi.fn()} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-0'));
    advance();
    fireEvent.click(stepDot(0));
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 1/3');
  });

  it('submit with required unanswered: jumps to the first missing question and marks it red, no reply', () => {
    const onReply = vi.fn();
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={onReply} />);
    fireEvent.click(stepDot(2));
    settle();
    clickSubmit();
    expect(onReply).not.toHaveBeenCalled();
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 1/3');
    expect(screen.getByTestId('elicitation-error-q0')).toBeInTheDocument();
  });

  it('submit with the last question fully answered: replies with the encoded content', () => {
    const onReply = vi.fn();
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={onReply} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-1'));
    advance();
    fireEvent.click(screen.getByTestId('elicitation-option-q1-0'));
    fireEvent.click(next());
    settle();
    fireEvent.change(screen.getByTestId('elicitation-field-q2'), { target: { value: 'Remark' } });
    clickSubmit();
    expect(onReply).toHaveBeenCalledWith({ action: 'accept', content: { q0: 'B', q1: ['C'], q2: 'Remark' } });
  });

  it('skip replies with decline', () => {
    const onReply = vi.fn();
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={onReply} />);
    fireEvent.click(screen.getByTestId('elicitation-skip-r1'));
    expect(onReply).toHaveBeenCalledWith({ action: 'decline' });
  });

  it('single-select "Other ideas" with text submitted replaces the original value', () => {
    const onReply = vi.fn();
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={onReply} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-other'));
    fireEvent.change(screen.getByTestId('elicitation-other-input-q0'), { target: { value: 'Custom idea' } });
    fireEvent.click(next());
    fireEvent.click(screen.getByTestId('elicitation-option-q1-0'));
    fireEvent.click(next());
    settle();
    clickSubmit();
    // Optional question 3 unanswered: confirm first; after confirming, submit the answered fields.
    expect(onReply).not.toHaveBeenCalled();
    expect(screen.getByTestId('elicitation-unanswered-r1')).toHaveTextContent('Notes');
    fireEvent.click(screen.getByTestId('elicitation-confirm-submit-r1'));
    expect(onReply).toHaveBeenCalledWith({ action: 'accept', content: { q0: 'Custom idea', q1: ['C'] } });
  });

  it('"Other ideas" selected but empty: required check blocks with a hint', () => {
    const onReply = vi.fn();
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={onReply} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-other'));
    fireEvent.click(next());
    expect(onReply).not.toHaveBeenCalled();
    expect(screen.getByTestId('elicitation-error-q0')).toHaveTextContent('Please enter your other ideas.');
  });

  it('manual navigation within the auto-advance delay does not stack another auto jump', () => {
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={vi.fn()} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-0')); // schedules an auto-advance to question 2 after 300ms
    fireEvent.click(stepDot(1));                                    // manually jump to question 2 within the delay
    advance();                                                      // if the old timer were still active it would stack a jump to question 3
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 2/3');
  });

  it('multiselect "Other ideas" checked but empty: required check blocks', () => {
    const onReply = vi.fn();
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={onReply} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-0'));
    advance();
    fireEvent.click(screen.getByTestId('elicitation-option-q1-other'));
    fireEvent.click(next());
    expect(onReply).not.toHaveBeenCalled();
    expect(screen.getByTestId('elicitation-error-q1')).toHaveTextContent('Please enter your other ideas.');
  });

  it('multiselect "Other ideas" checked and filled: appended to the end of the array on submit', () => {
    const onReply = vi.fn();
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={onReply} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-0'));
    advance();
    fireEvent.click(screen.getByTestId('elicitation-option-q1-0'));
    fireEvent.click(screen.getByTestId('elicitation-option-q1-other'));
    fireEvent.change(screen.getByTestId('elicitation-other-input-q1'), { target: { value: 'Must work offline' } });
    fireEvent.click(next());
    settle();
    clickSubmit();
    fireEvent.click(screen.getByTestId('elicitation-confirm-submit-r1'));
    expect(onReply).toHaveBeenCalledWith({
      action: 'accept',
      content: { q0: 'A', q1: ['C', 'Must work offline'] },
    });
  });

  it('a single-select as the last question stays on submit; no auto-advance or auto-submit', () => {
    const onReply = vi.fn();
    const singleLast = {
      type: 'object',
      properties: { q0: { type: 'string', title: 'Only question', oneOf: [{ const: 'A', title: 'A' }] } },
      required: ['q0'],
    };
    render(<ElicitationWizard requestId="r1" schema={singleLast} onReply={onReply} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-0'));
    advance();
    expect(screen.getByTestId('elicitation-submit-r1')).toBeInTheDocument();
    expect(onReply).not.toHaveBeenCalled();
  });

  // Regression: the primary button reuses the same node in place between "Next question" and "Submit"; a second rapid click
  // (or Enter while focus has not moved) would land the previous step's intent on submit, silently submitting partial answers.
  it('primary button is briefly quiet when stepping into the last question: a second rapid click does not submit', () => {
    const onReply = vi.fn();
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={onReply} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-0'));
    advance();
    fireEvent.click(screen.getByTestId('elicitation-option-q1-0'));
    fireEvent.click(next());
    expect(submitBtn()).toBeDisabled();
    clickSubmit();
    clickSubmit();
    expect(onReply).not.toHaveBeenCalled();
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 3/3');
  });

  it('focus moves off the primary button after stepping into the last question, so Enter does not land on submit', () => {
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={vi.fn()} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-0'));
    advance();
    fireEvent.click(screen.getByTestId('elicitation-option-q1-0'));
    const nextButton = next();
    nextButton.focus();
    expect(nextButton).toHaveFocus();
    fireEvent.click(nextButton);
    expect(submitBtn()).not.toHaveFocus();
  });

  it('confirm first when questions are unanswered: cancel does not submit and keeps answers; only confirming replies', () => {
    const onReply = vi.fn();
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={onReply} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-1'));
    advance();
    fireEvent.click(screen.getByTestId('elicitation-option-q1-0'));
    fireEvent.click(next());
    settle();
    clickSubmit();
    expect(onReply).not.toHaveBeenCalled();
    expect(screen.getByTestId('elicitation-unanswered-r1')).toHaveTextContent('Notes');
    fireEvent.click(screen.getByTestId('elicitation-confirm-cancel-r1'));
    expect(onReply).not.toHaveBeenCalled();
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 3/3');
    clickSubmit();
    fireEvent.click(screen.getByTestId('elicitation-confirm-submit-r1'));
    expect(onReply).toHaveBeenCalledWith({ action: 'accept', content: { q0: 'B', q1: ['C'] } });
  });
});


describe('ElicitationWizard collapse/expand (work item 56330)', () => {
  const toggle = () => screen.getByTestId('elicitation-toggle-r1');

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('collapsible defaults off: no collapse entry, no fade-out class', () => {
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={vi.fn()} />);
    expect(screen.queryByTestId('elicitation-toggle-r1')).toBeNull();
    expect(screen.getByTestId('elicitation-skip-r1')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-step-r1-0')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-option-q0-0')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-wizard-r1').className).toBe('aw-cl-wizard');
  });

  it('expanded by default; clicking the arrow collapses to one line, clicking again restores the full card', () => {
    render(<ElicitationWizard requestId="r1" message="Please confirm the following points" schema={schema} collapsible onReply={vi.fn()} />);
    expect(screen.getByTestId('elicitation-wizard-r1')).toHaveClass('aw-cl-wizard');
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(toggle()).toHaveAccessibleName('Collapse question card');

    fireEvent.click(toggle());
    expect(screen.getByTestId('elicitation-collapsed-r1')).toBeInTheDocument();
    expect(screen.getByText('Please confirm the following points')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 1/3');
    expect(screen.queryByTestId('elicitation-skip-r1')).toBeNull();
    expect(screen.queryByTestId('elicitation-step-r1-0')).toBeNull();
    expect(screen.queryByTestId('elicitation-option-q0-0')).toBeNull();
    expect(screen.queryByTestId('elicitation-prev-r1')).toBeNull();
    expect(screen.queryByTestId('elicitation-next-r1')).toBeNull();
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(toggle()).toHaveAccessibleName('Expand question card');

    fireEvent.click(toggle());
    expect(screen.getByTestId('elicitation-skip-r1')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-step-r1-0')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-option-q0-0')).toBeInTheDocument();
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
  });

  it('collapsing does not lose answers: the current question and filled answers are preserved after restoring', () => {
    const onReply = vi.fn();
    render(<ElicitationWizard requestId="r1" schema={schema} collapsible onReply={onReply} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-1'));
    advance();
    fireEvent.click(toggle());
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 2/3');
    fireEvent.click(toggle());
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 2/3');
    fireEvent.click(screen.getByTestId('elicitation-option-q1-0'));
    fireEvent.click(next());
    settle();
    clickSubmit();
    fireEvent.click(screen.getByTestId('elicitation-confirm-submit-r1'));
    expect(onReply).toHaveBeenCalledWith({ action: 'accept', content: { q0: 'B', q1: ['C'] } });
  });

  it('the collapse button stays clickable while submit/skip is in flight (submitting), without blocking the original flow', () => {
    render(<ElicitationWizard requestId="r1" schema={schema} submitting collapsible onReply={vi.fn()} />);
    expect(toggle()).toBeEnabled();
    fireEvent.click(toggle());
    expect(screen.getByTestId('elicitation-collapsed-r1')).toBeInTheDocument();
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
  });

  it('collapse/expand switches instantly, without inline height or transitions', () => {
    render(<ElicitationWizard requestId="r1" schema={schema} collapsible onReply={vi.fn()} />);
    const root = screen.getByTestId('elicitation-wizard-r1');
    fireEvent.click(toggle());
    expect(root).toHaveClass('aw-cl-wizard', 'collapsed');
    expect(root.style.height).toBe('');
    expect(root.style.transition).toBe('');
    fireEvent.click(toggle());
    expect(root).not.toHaveClass('collapsed');
    expect(screen.getByTestId('elicitation-skip-r1')).toBeInTheDocument();
    expect(root.style.height).toBe('');
  });

  it('dismissing marks the fade-out class only when collapsible is enabled', () => {
    const first = render(<ElicitationWizard requestId="r1" schema={schema} collapsible dismissing onReply={vi.fn()} />);
    expect(screen.getByTestId('elicitation-wizard-r1')).toHaveClass('is-dismissing');
    first.unmount();
    render(<ElicitationWizard requestId="r1" schema={schema} dismissing onReply={vi.fn()} />);
    expect(screen.getByTestId('elicitation-wizard-r1')).not.toHaveClass('is-dismissing');
  });
});

describe('Elicitation live locale changes', () => {  afterEach(async () => { await i18n.changeLanguage('zh-CN'); });
  it.each([undefined, 'unknown', 'CONFIRMATION_REQUIRED'])('translates only a declared Runtime heading (%s) without losing an answer draft', async (kind) => {
    const rawSchema = {
      type: 'object', 'x-autowonder-message-kind': kind,
      properties: { answer: { type: 'string', title: 'Original question {0}' } },
    };
    render(<ElicitationWizard requestId="r1" message="Your confirmation is needed" schema={rawSchema} onReply={vi.fn()} />);
    fireEvent.change(screen.getByTestId('elicitation-field-answer'), { target: { value: "User original text O'Reilly {1}" } });
    await act(async () => { await i18n.changeLanguage('en-US'); });
    const heading = kind === 'CONFIRMATION_REQUIRED' ? 'Your confirmation is needed' : 'Your confirmation is needed';
    expect(screen.getByTestId('elicitation-wizard-r1')).toHaveAttribute('aria-label', heading);
    expect(screen.getByText(heading)).toBeInTheDocument();
    expect(screen.getByText('Original question {0}')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-field-answer')).toHaveValue("User original text O'Reilly {1}");
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(screen.getByText('Your confirmation is needed')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-field-answer')).toHaveValue("User original text O'Reilly {1}");
  });
  it('updates visible validation without touching schema names, selected answers or other-text drafts', async () => {
    const reply = vi.fn();
    render(<ElicitationWizard requestId="r1" schema={schema} onReply={reply} />);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-other'));
    fireEvent.click(next());
    expect(screen.getByTestId('elicitation-error-q0')).toHaveTextContent('Please enter your other ideas.');
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(screen.getByTestId('elicitation-error-q0')).toHaveTextContent('Please enter your other ideas.');
    expect(screen.getByText('<b>Tech stack</b>')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-wizard-r1').querySelector('b')).toBeNull();
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 1/3');
    fireEvent.change(screen.getByTestId('elicitation-other-input-q0'), { target: { value: '<b>My proposal</b>' } });
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(screen.getByTestId('elicitation-other-input-q0')).toHaveValue('<b>My proposal</b>');
    fireEvent.click(next());
    fireEvent.click(screen.getByTestId('elicitation-option-q1-0'));
    fireEvent.click(next());
    await act(async () => { await i18n.changeLanguage('en-US'); });
    // This describe uses real timers: wait out the primary button's quiet period after stepping into the last question.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
    fireEvent.click(screen.getByTestId('elicitation-submit-r1'));
    fireEvent.click(screen.getByTestId('elicitation-confirm-submit-r1'));
    expect(reply).toHaveBeenCalledWith({ action: 'accept', content: { q0: '<b>My proposal</b>', q1: ['C'] } });
  });
  it('refreshes memoized unsupported-schema fallback and required labels', async () => {
    const raw = { type: 'array', description: 'Raw description provided by the tool' };
    render(<ElicitationWizard requestId="r1" schema={raw} onReply={vi.fn()} />);
    fireEvent.click(screen.getByTestId('elicitation-submit-r1'));
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(screen.getByText('Answer (JSON)')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-error-_raw')).toHaveTextContent('Please fill in “Answer (JSON)”.');
    expect(screen.getByTestId('elicitation-raw-schema-_raw')).toHaveTextContent('Raw description provided by the tool');
  });
  it('switches the collapse/expand entry label with the live locale', async () => {
    render(<ElicitationWizard requestId="r1" schema={schema} collapsible onReply={vi.fn()} />);
    const toggle = () => screen.getByTestId('elicitation-toggle-r1');
    expect(toggle()).toHaveAccessibleName('Collapse question card');
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(toggle()).toHaveAccessibleName('Collapse question card');
    fireEvent.click(toggle());
    expect(toggle()).toHaveAccessibleName('Expand question card');
    expect(screen.getByTestId('elicitation-count-r1')).toHaveTextContent('Question 1/3');
  });
});
