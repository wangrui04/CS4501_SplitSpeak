import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ExpenseDetailsModal from './ExpenseDetailsModal';
import * as api from '../api';
import { invokeReactHandler } from '../testUtils';

// #44/#45: view a saved expense's itemized details and edit it.

const group = { id: 1, name: 'Apartment 4B', members: ['Sarah', 'Kayla', 'Rui'] };

function itemized(overrides = {}) {
  return {
    id: 7,
    description: 'Dinner',
    payer: 'Sarah',
    totalCents: 3300,
    shares: [
      { name: 'Sarah', cents: 1100 },
      { name: 'Kayla', cents: 1100 },
      { name: 'Rui', cents: 1100 },
    ],
    payments: [{ name: 'Sarah', cents: 3300 }],
    lineItems: [
      {
        name: 'Pizza',
        quantity: 2,
        unitPriceCents: 1000,
        totalCents: 2000,
        shares: { Sarah: 1000, Kayla: 1000 },
      },
      { name: 'Wings', totalCents: 1000, participants: ['Rui'], paidBy: 'Rui' },
    ],
    charges: [{ kind: 'tip', amountCents: 300 }],
    version: 3,
    ...overrides,
  };
}

function legacy(overrides = {}) {
  return {
    id: 8,
    description: 'Groceries',
    payer: 'Sarah',
    totalCents: 900,
    shares: [
      { name: 'Sarah', cents: 300 },
      { name: 'Kayla', cents: 300 },
      { name: 'Rui', cents: 300 },
    ],
    payments: [{ name: 'Sarah', cents: 900 }],
    // The API always returns these, empty for expenses saved without items.
    lineItems: [],
    charges: [],
    version: 1,
    ...overrides,
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderModal(expense, props = {}) {
  vi.spyOn(api, 'fetchExpenseDetails').mockResolvedValue(expense);
  const onClose = vi.fn();
  const onSaved = vi.fn().mockResolvedValue(undefined);
  const utils = render(
    <ExpenseDetailsModal
      group={group}
      expenseId={expense.id}
      onClose={onClose}
      onSaved={onSaved}
      {...props}
    />
  );
  await screen.findByRole('button', { name: 'Edit expense' });
  return { ...utils, onClose, onSaved };
}

function edit() {
  fireEvent.click(screen.getByRole('button', { name: 'Edit expense' }));
}

function setMoney(label, value) {
  const input = screen.getByLabelText(label);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
  return input;
}

function save() {
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
}

describe('ExpenseDetailsModal: viewing', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a loading state, then the itemized breakdown and who owes whom', async () => {
    const pending = deferred();
    vi.spyOn(api, 'fetchExpenseDetails').mockReturnValue(pending.promise);

    render(<ExpenseDetailsModal group={group} expenseId={7} onClose={vi.fn()} />);
    expect(screen.getByText('Loading details...')).toBeInTheDocument();
    expect(api.fetchExpenseDetails).toHaveBeenCalledWith(1, 7);

    await act(async () => pending.resolve(itemized({ charges: [{ kind: 'tip', amountCents: 300 }, {}] })));

    expect(screen.getByRole('heading', { name: 'Dinner' })).toBeInTheDocument();
    expect(screen.getByText('$33.00')).toBeInTheDocument();
    expect(screen.getByText('Quantity: 2')).toBeInTheDocument();
    expect(screen.getByText('tip')).toBeInTheDocument();
    // A charge without a kind or amount gets a generic label and $0.00.
    expect(screen.getByText('Additional charge')).toBeInTheDocument();

    const pizza = screen.getByText('Pizza').closest('.detail-item');
    expect(within(pizza).getByText('$20.00')).toBeInTheDocument();
    expect(within(pizza).getByText('Sarah')).toBeInTheDocument();
    expect(within(pizza).getByText('Kayla')).toBeInTheDocument();
    expect(within(pizza).queryByText('Rui')).not.toBeInTheDocument();

    // Equal debts are listed in roster order.
    const transferList = document.querySelector('.detail-transfers');
    const transfers = within(transferList).getAllByText(/ owes /);
    expect(transfers.map((node) => node.textContent)).toEqual(['Kayla owes Sarah', 'Rui owes Sarah']);
    expect(document.querySelector('.detail-avatar').textContent).toBe('K');
  });

  it('shows a legacy expense without items as one line and settles when paid evenly', async () => {
    await renderModal(legacy({
      totalCents: 500,
      shares: [{ name: 'Sarah', cents: 500 }, { name: 'Kayla', cents: 0 }],
      payments: [{ name: 'Sarah', cents: 500 }],
    }));

    expect(screen.getByText('Individual items were not saved for this expense.')).toBeInTheDocument();
    const line = screen.getByText('Individual items were not saved for this expense.').closest('.detail-item');
    expect(within(line).getByText('Sarah')).toBeInTheDocument();
    expect(within(line).queryByText('Kayla')).not.toBeInTheDocument();
    expect(screen.getByText(/No outstanding payments/)).toBeInTheDocument();
  });

  it('counts payments from people outside the roster', async () => {
    await renderModal(legacy({ payments: [{ name: 'Guest', cents: 900 }] }));
    // Nobody in the roster is owed, so nothing is listed.
    expect(screen.getByText(/No outstanding payments/)).toBeInTheDocument();
  });

  it('shows the load error, or a fallback message when there is none', async () => {
    vi.spyOn(api, 'fetchExpenseDetails').mockRejectedValue(new Error('Expense not found'));
    const { unmount } = render(<ExpenseDetailsModal group={group} expenseId={9} onClose={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Expense not found');
    unmount();

    vi.spyOn(api, 'fetchExpenseDetails').mockRejectedValue(new Error(''));
    render(<ExpenseDetailsModal group={group} expenseId={9} onClose={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load this expense.');
  });

  it('ignores a load that finishes after the dialog closed', async () => {
    const loaded = deferred();
    vi.spyOn(api, 'fetchExpenseDetails').mockReturnValueOnce(loaded.promise);
    const first = render(<ExpenseDetailsModal group={group} expenseId={7} onClose={vi.fn()} />);
    first.unmount();
    await act(async () => loaded.resolve(itemized()));

    const failed = deferred();
    vi.spyOn(api, 'fetchExpenseDetails').mockReturnValueOnce(failed.promise);
    const second = render(<ExpenseDetailsModal group={group} expenseId={7} onClose={vi.fn()} />);
    second.unmount();
    await act(async () => failed.reject(new Error('late')));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes with Escape, the backdrop, and both close buttons', async () => {
    const { onClose } = await renderModal(itemized());

    fireEvent.keyDown(window, { key: 'a' });
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Close' })[0]).toBeEnabled());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    const dialog = screen.getByRole('dialog');
    fireEvent.mouseDown(dialog.parentElement);
    expect(onClose).toHaveBeenCalledTimes(2);
    // A mousedown inside the dialog does not close it.
    fireEvent.mouseDown(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
    const closeButtons = screen.getAllByRole('button', { name: 'Close', exact: true });
    expect(closeButtons).toHaveLength(2);
    closeButtons.forEach((button, index) => {
      fireEvent.click(button);
      expect(onClose).toHaveBeenCalledTimes(3 + index);
    });
  });
});

// #44: the view (not edit) mode shows who paid, each share, and who owes whom.
describe('ExpenseDetailsModal: view mode summary', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows who paid the expense', async () => {
    await renderModal(legacy());

    expect(screen.getByText('Paid by Sarah')).toBeInTheDocument();
  });

  it("lists each person's share with its amount", async () => {
    await renderModal(legacy({
      totalCents: 1000,
      shares: [
        { name: 'Sarah', cents: 334 },
        { name: 'Kayla', cents: 333 },
        { name: 'Rui', cents: 333 },
      ],
      payments: [{ name: 'Sarah', cents: 1000 }],
    }));

    const list = screen.getByRole('list', { name: "Each person's share" });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      "Sarah's share$3.34",
      "Kayla's share$3.33",
      "Rui's share$3.33",
    ]);
  });

  it('writes each transfer as one sentence beside its amount', async () => {
    await renderModal(legacy());

    const sentences = screen.getAllByText(/^\w+ owes Sarah$/);
    expect(sentences.map((node) => node.textContent)).toEqual([
      'Kayla owes Sarah',
      'Rui owes Sarah',
    ]);
    const kayla = sentences[0].closest('.detail-transfer');
    expect(within(kayla).getByText('$3.00')).toBeInTheDocument();
  });

  it('keeps the summary out of edit mode', async () => {
    await renderModal(legacy());
    edit();

    expect(screen.queryByText('Paid by Sarah')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: "Each person's share" })).not.toBeInTheDocument();
  });
});

describe('ExpenseDetailsModal: editing', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('saves an edited description and payer, then refreshes and closes', async () => {
    const update = vi.spyOn(api, 'updateExpense').mockResolvedValue({ ok: true });
    const { onClose, onSaved } = await renderModal(legacy());
    edit();

    expect(screen.getByText('Edit expense', { selector: 'span' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Big groceries' } });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Kayla' } });
    // Kayla now paid, so Sarah and Rui owe her.
    expect(screen.getAllByText(/ owes Kayla$/).map((node) => node.textContent))
      .toEqual(['Sarah owes Kayla', 'Rui owes Kayla']);

    save();

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith(1, 8, expect.objectContaining({
      description: 'Big groceries',
      payer: 'Kayla',
      payments: [{ name: 'Kayla', cents: 900 }],
      version: 1,
    }));
    expect(onSaved).toHaveBeenCalled();
  });

  it('saves without an onSaved callback', async () => {
    vi.spyOn(api, 'updateExpense').mockResolvedValue({ ok: true });
    const { onClose } = await renderModal(legacy(), { onSaved: undefined });
    edit();
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('changing the total drops itemization and redistributes shares', async () => {
    await renderModal(itemized());
    edit();

    setMoney('Total amount ($)', '40.00');

    expect(screen.getByText('Individual items were not saved for this expense.')).toBeInTheDocument();
    expect(screen.getByText('Paid: $40.00')).toBeInTheDocument();
    expect(screen.getByText('Shares: $40.00')).toBeInTheDocument();
    expect(screen.getByLabelText('Share for Sarah')).toHaveValue('13.33');
    expect(screen.getByLabelText('Share for Rui')).toHaveValue('13.34');
  });

  it('ignores invalid, zero, and negative totals, and commits on Enter', async () => {
    await renderModal(legacy());
    edit();

    const total = setMoney('Total amount ($)', 'abc');
    expect(total).toHaveValue('9.00');

    setMoney('Total amount ($)', '-5');
    expect(total).toHaveValue('9.00');

    setMoney('Total amount ($)', '0');
    expect(screen.getByText('Paid: $9.00')).toBeInTheDocument();

    fireEvent.change(total, { target: { value: '12' } });
    fireEvent.keyDown(total, { key: 'a' });
    fireEvent.keyDown(total, { key: 'Enter' });
    fireEvent.blur(total);
    expect(screen.getByText('Paid: $12.00')).toBeInTheDocument();
  });

  it('splits a new total evenly when nobody had a share yet', async () => {
    await renderModal(legacy({
      shares: [
        { name: 'Sarah', cents: 0 },
        { name: 'Kayla', cents: 0 },
        { name: 'Rui', cents: 0 },
      ],
    }));
    edit();

    setMoney('Total amount ($)', '9.00');

    expect(screen.getByLabelText('Share for Kayla')).toHaveValue('3.00');
    expect(screen.getByText('Shares: $9.00')).toBeInTheDocument();
  });

  it('handles a group without a member list', async () => {
    await renderModal(legacy({ shares: [], payments: [] }), { group: { id: 1, name: 'Solo' } });
    edit();

    setMoney('Total amount ($)', '6.00');

    expect(screen.getByText('Paid: $6.00')).toBeInTheDocument();
    expect(screen.getByText('Shares: $0.00')).toBeInTheDocument();
  });

  it('repricing an item updates its sharers, the payer, and the total', async () => {
    const update = vi.spyOn(api, 'updateExpense').mockResolvedValue({ ok: true });
    const { onClose } = await renderModal(itemized());
    edit();

    fireEvent.change(screen.getByLabelText('Item 1 name'), { target: { value: 'Large pizza' } });
    setMoney('Large pizza price ($)', '30.00');

    expect(screen.getByText('Paid: $43.00')).toBeInTheDocument();
    expect(screen.getByLabelText('Share for Sarah')).toHaveValue('16.00');
    expect(screen.getByLabelText('Share for Rui')).toHaveValue('11.00');

    // Wings were paid by Rui, who had no payment entry yet.
    setMoney('Wings price ($)', '15.00');
    expect(screen.getByLabelText('Paid by Rui')).toHaveValue('5.00');
    expect(screen.getByText('Paid: $48.00')).toBeInTheDocument();

    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());

    const payload = update.mock.calls[0][2];
    expect(payload.totalCents).toBe(4800);
    expect(payload.lineItems[0]).toMatchObject({ name: 'Large pizza', totalCents: 3000, shares: { Sarah: 1500, Kayla: 1500 } });
    expect(payload.lineItems[0]).not.toHaveProperty('unitPriceCents');
    expect(payload.lineItems[1].shares).toEqual({ Rui: 1500 });
  });

  it('changes who shares an item with the checkboxes', async () => {
    await renderModal(itemized());
    edit();

    const pizza = screen.getByLabelText('Item 1 name').closest('.detail-item');
    const box = (name) => within(pizza).getByRole('checkbox', { name });

    fireEvent.click(box('Kayla'));
    expect(box('Kayla')).not.toBeChecked();
    expect(screen.getByLabelText('Share for Sarah')).toHaveValue('21.00');

    fireEvent.click(box('Rui'));
    expect(box('Rui')).toBeChecked();
    expect(screen.getByLabelText('Share for Sarah')).toHaveValue('11.00');
    expect(screen.getByLabelText('Share for Rui')).toHaveValue('21.00');

    // Removing the last sharer of an item is not allowed.
    const wings = screen.getByLabelText('Item 2 name').closest('.detail-item');
    fireEvent.click(within(wings).getByRole('checkbox', { name: 'Rui' }));
    expect(within(wings).getByRole('checkbox', { name: 'Rui' })).toBeChecked();
  });

  it('ignores edits that would make an item negative or leave it with no sharers', async () => {
    await renderModal(legacy({
      shares: [
        { name: 'Sarah', cents: 0 },
        { name: 'Kayla', cents: 0 },
        { name: 'Rui', cents: 0 },
      ],
      lineItems: [
        // Refund larger than the price: the item total is negative.
        { name: 'Refunded', unitPriceCents: 100, refundCents: 500, participants: ['Sarah'] },
        // No shares and no participants, and nobody has a share.
        { name: 'Misc', totalCents: 900, shares: {} },
        // No price fields at all.
        { name: 'Freebie', participants: ['Rui'] },
      ],
    }));
    edit();

    const refunded = screen.getByLabelText('Item 1 name').closest('.detail-item');
    fireEvent.click(within(refunded).getByRole('checkbox', { name: 'Kayla' }));
    expect(within(refunded).getByRole('checkbox', { name: 'Kayla' })).not.toBeChecked();

    setMoney('Misc price ($)', '12.00');
    expect(screen.getByText('Paid: $9.00')).toBeInTheDocument();
    expect(screen.getByLabelText('Freebie price ($)')).toHaveValue('0.00');
  });

  it('adds the first sharer to an item nobody was sharing', async () => {
    await renderModal(legacy({
      totalCents: 600,
      shares: [
        { name: 'Sarah', cents: 0 },
        { name: 'Kayla', cents: 0 },
        { name: 'Rui', cents: 0 },
      ],
      payments: [{ name: 'Sarah', cents: 600 }],
      lineItems: [{ name: 'Snacks', totalCents: 600 }],
    }));
    edit();

    const snacks = screen.getByLabelText('Item 1 name').closest('.detail-item');
    fireEvent.click(within(snacks).getByRole('checkbox', { name: 'Kayla' }));

    expect(within(snacks).getByRole('checkbox', { name: 'Kayla' })).toBeChecked();
    expect(screen.getByLabelText('Share for Kayla')).toHaveValue('6.00');
    expect(screen.getByText('Shares: $6.00')).toBeInTheDocument();
  });

  it('edits each person’s paid amount and share, allowing negative payments', async () => {
    await renderModal(legacy());
    edit();

    setMoney('Paid by Kayla', '1.00');
    setMoney('Paid by Sarah', '-1.00');
    expect(screen.getByText('Paid: $0.00')).toBeInTheDocument();

    const share = setMoney('Share for Sarah', '-1.00');
    expect(share).toHaveValue('3.00');
    setMoney('Share for Sarah', '4');
    expect(screen.getByText('Shares: $10.00')).toBeInTheDocument();

    save();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The amount paid and individual shares must both equal $9.00.'
    );

    // Typing clears the error.
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Groceries!' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('cancel restores the saved values', async () => {
    await renderModal(legacy());
    edit();
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Changed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.getByRole('heading', { name: 'Groceries' })).toBeInTheDocument();
    edit();
    expect(screen.getByLabelText('Description')).toHaveValue('Groceries');
  });

  it.each([
    ['a blank description', legacy(), (screen) => {
      fireEvent.change(screen.getByLabelText('Description'), { target: { value: '  ' } });
    }, 'Description is required.'],
    ['a zero total', legacy({ totalCents: 0, shares: [], payments: [] }), null,
      'Total must be greater than $0.'],
    ['a negative share', legacy({
      shares: [
        { name: 'Sarah', cents: -100 },
        { name: 'Kayla', cents: 1000 },
        { name: 'Rui', cents: 0 },
      ],
    }), null, 'Individual shares cannot be negative.'],
    ['items that do not add up', legacy({
      lineItems: [{ name: 'Bread', totalCents: 300 }],
      charges: [{ kind: 'fee' }],
    }), null, 'Item prices and charges must match the total.'],
    ['only charges that do not add up', legacy({ charges: [{ kind: 'fee', amountCents: 100 }] }), null,
      'Item prices and charges must match the total.'],
  ])('rejects saving %s', async (_, expense, change, message) => {
    const update = vi.spyOn(api, 'updateExpense');
    await renderModal(expense);
    edit();
    change?.(screen);

    save();

    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(update).not.toHaveBeenCalled();
  });

  it('shows the server error, or a fallback, when saving fails', async () => {
    vi.spyOn(api, 'updateExpense').mockRejectedValueOnce(new Error('Expense was modified.'));
    const { onClose } = await renderModal(legacy());
    edit();

    save();
    expect(await screen.findByRole('alert')).toHaveTextContent('Expense was modified.');

    vi.spyOn(api, 'updateExpense').mockRejectedValueOnce(new Error(''));
    save();
    expect(await screen.findByText('Unable to save changes.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('cannot be closed or saved twice while a save is in flight', async () => {
    const saving = deferred();
    const update = vi.spyOn(api, 'updateExpense').mockReturnValue(saving.promise);
    const { onClose } = await renderModal(legacy());
    edit();

    save();
    const saveButton = screen.getByRole('button', { name: 'Saving...' });
    expect(saveButton).toBeDisabled();

    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.mouseDown(screen.getByRole('presentation'));
    // Even if the disabled button's handler runs, it does nothing.
    await act(async () => invokeReactHandler(saveButton, 'onClick'));
    expect(onClose).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);

    await act(async () => saving.resolve({ ok: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});


describe('ExpenseDetailsModal: soft deletion', () => {
  beforeEach(() => vi.restoreAllMocks());
  it('hides delete for non-creators', async () => {
    await renderModal(itemized({ createdBy: 'Sarah' }), { currentUser: 'Kayla' });
    expect(screen.queryByRole('button', { name: 'Delete expense' })).not.toBeInTheDocument();
  });
  it('cancels deletion via all dismissal controls and confirms only on explicit action', async () => {
    const expense = itemized({ createdBy: 'Sarah' });
    const onDeleted = vi.fn();
    const del = vi.spyOn(api, 'deleteExpense').mockResolvedValue({ ok: true });
    const { onClose, onSaved } = await renderModal(expense, { currentUser: 'Sarah', onDeleted });
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'Delete expense' }));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    open();
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement);
    expect(del).not.toHaveBeenCalled();
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Delete expense' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(del).toHaveBeenCalledWith(1, 7);
    expect(onDeleted).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it.each([['Conflict', 'Conflict'], ['', 'Unable to delete expense.']])('reports a failed deletion (%s)', async (message, expected) => {
    const del = vi.spyOn(api, 'deleteExpense').mockRejectedValue(new Error(message));
    const { onClose } = await renderModal(itemized({ createdBy: 'Sarah' }), { currentUser: 'Sarah' });
    fireEvent.click(screen.getByRole('button', { name: 'Delete expense' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete expense' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(expected);
    expect(del).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });
});
