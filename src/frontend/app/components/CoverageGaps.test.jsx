import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import AddExpenseModal from './AddExpenseModal';
import ItemizedPreview from './ItemizedPreview';
import ManualEntryForm from './ManualEntryForm';
import NamePicker from './NamePicker';
import SettleUpModal from './SettleUpModal';
import GroupView from './GroupView';
import ErrorMessage from './ErrorMessage';
import RightSidebar from './RightSidebar';
import Sidebar from './Sidebar';
import * as api from '../api';
import { formatWhen } from '../dates';
import { formatCents } from '../money';
import { invokeReactHandler } from '../testUtils';

// Edge cases in the smaller components that the feature tests skip.

const group = { id: 1, name: 'Apartment 4B', members: ['Sarah', 'Kayla', 'Rui'] };

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('AddExpenseModal edge cases', () => {
  function renderModal(props = {}) {
    const onClose = vi.fn();
    const utils = render(
      <AddExpenseModal isOpen onClose={onClose} group={group} currentUser="Sarah" {...props} />
    );
    return { ...utils, onClose };
  }

  const textbox = () => screen.getByRole('textbox', { name: 'Describe your expense' });

  it('renders nothing when closed', () => {
    const { container } = renderModal({ isOpen: false });
    expect(container).toBeEmptyDOMElement();
  });

  it('sends with Enter, not Shift+Enter or an empty message, and can reset', async () => {
    const chat = vi.spyOn(api, 'sendChatMessage').mockResolvedValue({
      type: 'question', question: 'Who paid?', conversationId: 5, promptCount: 1,
    });
    renderModal();

    fireEvent.keyDown(textbox(), { key: 'Enter' });
    fireEvent.change(textbox(), { target: { value: 'Dinner was $30' } });
    fireEvent.keyDown(textbox(), { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(textbox(), { key: 'a' });
    expect(chat).not.toHaveBeenCalled();

    fireEvent.keyDown(textbox(), { key: 'Enter' });
    expect(await screen.findByText('Who paid?')).toBeInTheDocument();
    expect(chat).toHaveBeenCalledWith({ groupId: 1, conversationId: null, message: 'Dinner was $30' });

    fireEvent.click(screen.getByRole('button', { name: 'Reset conversation' }));
    expect(screen.queryByText('Who paid?')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Prompt count: 0 of 5')).toBeInTheDocument();
  });

  it('closes on a backdrop click but not a click inside', () => {
    const { onClose } = renderModal();
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('presentation'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('sends the restaurant example', async () => {
    const chat = vi.spyOn(api, 'sendChatMessage').mockResolvedValue({ type: 'question', question: 'Prices?' });
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Try restaurant split' }));
    await screen.findByText('Prices?');
    expect(chat.mock.calls[0][0].message).toMatch(/^Kayla and I shared the nachos/);
  });

  it('preview Edit in chat focuses the input and Cancel hides the preview', async () => {
    vi.spyOn(api, 'sendChatMessage').mockResolvedValue({
      type: 'preview',
      conversationId: 5,
      promptCount: 1,
      preview: {
        payer: 'Sarah', totalCents: 900, validated: true,
        shares: [{ name: 'Sarah', cents: 900 }],
      },
    });
    renderModal();
    fireEvent.change(textbox(), { target: { value: 'I paid $9' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));
    await screen.findByTestId('itemized-preview');

    fireEvent.click(screen.getByRole('button', { name: 'Edit in chat' }));
    expect(textbox()).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('itemized-preview')).not.toBeInTheDocument();
  });

  it('offers manual entry from the prompt-limit warning, prefilled from the first message', async () => {
    vi.spyOn(api, 'sendChatMessage').mockResolvedValue({
      type: 'question', question: 'Anything else?', conversationId: 5, promptCount: 5,
    });
    renderModal();
    fireEvent.change(textbox(), { target: { value: 'Pizza night' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));
    await screen.findByText('Anything else?');

    fireEvent.click(screen.getByRole('button', { name: 'Enter expense manually' }));

    expect(screen.getByRole('tab', { name: /manual entry/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Description')).toHaveValue('Pizza night');
  });
});

describe('ItemizedPreview edge cases', () => {
  it('renders nothing without a preview', () => {
    const { container } = render(<ItemizedPreview preview={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('derives the total and sharers when the preview omits them', () => {
    render(
      <ItemizedPreview
        conversationId={1}
        preview={{
          payer: 'Sarah',
          items: [
            { name: 'Nachos', amountCents: 1200, shares: { Sarah: 600, Kayla: 600, Rui: 0 } },
            { name: 'Soda', amount_cents: 300 },
            { cents: 100 },
            {},
          ],
          shares: [{ name: 'Sarah' }],
        }}
      />
    );

    const total = screen.getByText('Total').closest('.itemline');
    expect(within(total).getByText('$16.00')).toBeInTheDocument();
    expect(screen.getByText('Split by: Sarah, Kayla')).toBeInTheDocument();
    // A share without cents shows as $0.00.
    const share = screen.getByText('Sarah', { selector: '.share-row span' }).closest('.itemline');
    expect(within(share).getByText('$0.00')).toBeInTheDocument();
  });

  it('refuses to confirm without a conversation', () => {
    const confirm = vi.spyOn(api, 'confirmExpense');
    render(<ItemizedPreview preview={{ payer: 'Sarah', totalCents: 100, shares: [] }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm expense' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Cannot confirm: missing conversation reference.');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('never confirms an unvalidated preview, even if the handler runs', async () => {
    const confirm = vi.spyOn(api, 'confirmExpense');
    render(
      <ItemizedPreview conversationId={1} preview={{ payer: 'Sarah', totalCents: 100, validated: false }} />
    );

    const button = screen.getByRole('button', { name: 'Confirm expense' });
    expect(button).toBeDisabled();
    await act(async () => invokeReactHandler(button, 'onClick'));

    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('ManualEntryForm edge cases', () => {
  it('re-adds a member in roster order and blocks an invalid submit', () => {
    const save = vi.spyOn(api, 'createManualExpense');
    const { container } = render(<ManualEntryForm group={group} currentUser="Sarah" />);

    const kayla = screen.getByRole('checkbox', { name: 'Kayla' });
    fireEvent.click(kayla);
    expect(kayla).not.toBeChecked();
    fireEvent.click(kayla);
    expect(kayla).toBeChecked();

    fireEvent.submit(container.querySelector('form'));
    expect(save).not.toHaveBeenCalled();
  });
});

describe('NamePicker edge cases', () => {
  it('asks for a profile if submitted with none selected', async () => {
    const onSelectUser = vi.fn();
    render(<NamePicker initialNames={[]} onSelectUser={onSelectUser} />);

    const button = screen.getByRole('button', { name: 'Continue as user' });
    expect(button).toBeDisabled();
    await act(async () => invokeReactHandler(button, 'onClick'));

    expect(screen.getByRole('alert')).toHaveTextContent('Please select a profile to continue');
    expect(onSelectUser).not.toHaveBeenCalled();
  });
});

describe('SettleUpModal edge cases', () => {
  const owed = { ...group, transfers: [{ from: 'Kayla', to: 'Sarah', cents: 3000 }] };

  function renderModal() {
    const onClose = vi.fn();
    render(<SettleUpModal isOpen onClose={onClose} group={owed} currentUser="Sarah" />);
    return { onClose };
  }

  it('sends a reminder only once on a double click', async () => {
    let finish;
    const remind = vi.spyOn(api, 'sendReminder').mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    renderModal();
    fireEvent.click(screen.getByRole('tab', { name: 'Send reminder' }));
    const button = screen.getByRole('button', { name: 'Send reminder' });

    // Both clicks land before React re-renders the button as disabled.
    act(() => {
      button.click();
      button.click();
    });
    await act(async () => finish({ ok: true }));

    expect(remind).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('Reminder sent to Kayla in SplitSpeak.');
  });

  it('reports a failed copy', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    renderModal();
    fireEvent.click(screen.getByRole('tab', { name: 'Send reminder' }));

    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not copy the message');
  });

  it('switches back to the record tab and closes from the backdrop', () => {
    const { onClose } = renderModal();
    fireEvent.click(screen.getByRole('tab', { name: 'Send reminder' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Record payment' }));
    expect(screen.getByRole('tab', { name: 'Record payment' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('presentation'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('GroupView edge cases', () => {
  it('groups undated and unparseable expenses, labels settled rows, and opens details', () => {
    const onExpenseClick = vi.fn();
    const evenly = {
      id: 1,
      description: 'Even split',
      totalCents: 500,
      shares: [{ name: 'Sarah', cents: 500 }],
      payments: [{ name: 'Sarah', cents: 500 }],
    };
    const garbled = { ...evenly, id: 2, description: 'Garbled date', created_at: 'not a date' };

    render(
      <GroupView
        group={group}
        expenses={[evenly, garbled]}
        currentUser="Sarah"
        onExpenseClick={onExpenseClick}
      />
    );

    const list = screen.getByRole('list', { name: 'EXPENSES' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getAllByText('settled')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'View Even split expense details' }));
    expect(onExpenseClick).toHaveBeenCalledWith(evenly);
  });
});

describe('small fallbacks', () => {
  it('ErrorMessage shows a default message', () => {
    render(<ErrorMessage />);
    expect(screen.getByText('An unexpected error occurred.')).toBeInTheDocument();
  });

  it('RightSidebar styles an unknown status as settled', () => {
    render(<RightSidebar balances={[{ name: 'Kayla', cents: 0, status: 'mystery' }]} />);
    expect(screen.getByText(/mystery/)).toHaveClass('settled');
  });

  it('Sidebar tolerates a missing friend list', () => {
    render(<Sidebar groups={[]} selectedGroupId={null} friends={null} currentUser="Sarah" />);
    expect(screen.getByRole('button', { name: 'Add friend' })).toBeDisabled();
  });

  it('formatCents treats missing cents as zero and formatWhen keeps bad dates', () => {
    expect(formatCents(undefined)).toBe('$0.00');
    expect(formatCents(null)).toBe('$0.00');
    expect(formatWhen('not a date')).toBe('not a date');
  });
});
