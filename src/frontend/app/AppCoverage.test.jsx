import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import App from './App';
import * as api from './api';

// App wiring not covered by the feature tests: session edge cases,
// load failures, and the group, expense-detail, and settle-up dialogs.

const groups = [
  { id: 1, name: 'Apartment 4B', members: ['Sarah', 'Kayla', 'Rui'] },
  { id: 2, name: 'Weekend trip', members: ['Sarah', 'Kayla', 'Rui', 'Aly', 'Ben'] },
];

const expense = {
  id: 11,
  description: 'Pizza',
  payer: 'Sarah',
  totalCents: 900,
  created_at: '2026-11-02 18:00:00',
  shares: [
    { name: 'Sarah', cents: 300 },
    { name: 'Kayla', cents: 300 },
    { name: 'Rui', cents: 300 },
  ],
  payments: [{ name: 'Sarah', cents: 900 }],
  lineItems: [],
  charges: [],
  version: 1,
};

function details(id) {
  return {
    id,
    summary: { totalBalance: 0, youOwe: 0, youAreOwed: 0 },
    balances: [],
    transfers: [],
  };
}

function signedIn() {
  vi.spyOn(api, 'fetchSession').mockResolvedValue({ name: 'Sarah' });
  vi.spyOn(api, 'fetchGroups').mockResolvedValue(groups);
  vi.spyOn(api, 'fetchGroup').mockImplementation((id) => Promise.resolve(details(id)));
  vi.spyOn(api, 'fetchGroupExpenses').mockResolvedValue([expense]);
  vi.spyOn(api, 'fetchSettlements').mockResolvedValue([]);
  vi.spyOn(api, 'fetchNotifications').mockResolvedValue([]);
}

async function renderSignedIn() {
  signedIn();
  render(<App />);
  await screen.findByRole('button', { name: 'View Pizza expense details' });
}

function groupNav() {
  return screen.getByRole('navigation', { name: 'Groups' });
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(api, 'fetchAvailableNames').mockResolvedValue(['Sarah', 'Kayla']);
});

describe('App session edge cases', () => {
  it('shows the name picker when the session has no name', async () => {
    vi.spyOn(api, 'fetchSession').mockResolvedValue({});
    render(<App />);
    expect(await screen.findByRole('region', { name: 'Sign in to SplitSpeak' })).toBeInTheDocument();
  });

  it('shows the name picker on a 401', async () => {
    vi.spyOn(api, 'fetchSession').mockRejectedValue(Object.assign(new Error('Not signed in'), { status: 401 }));
    render(<App />);
    expect(await screen.findByRole('region', { name: 'Sign in to SplitSpeak' })).toBeInTheDocument();
  });

  it('shows the name picker when a recheck after an error finds no session', async () => {
    vi.spyOn(api, 'fetchSession')
      .mockRejectedValueOnce(new Error('Server down'))
      .mockResolvedValueOnce({});
    render(<App />);
    expect(await screen.findByRole('region', { name: 'Sign in to SplitSpeak' })).toBeInTheDocument();
    expect(api.fetchSession).toHaveBeenCalledTimes(2);
  });

  it('shows a fallback error when groups fail to load after signing in', async () => {
    vi.spyOn(api, 'fetchSession').mockRejectedValue(Object.assign(new Error('Not signed in'), { status: 401 }));
    vi.spyOn(api, 'login').mockResolvedValue({ name: 'Sarah' });
    vi.spyOn(api, 'fetchGroups').mockRejectedValue(new Error(''));
    vi.spyOn(api, 'fetchNotifications').mockResolvedValue([]);
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Continue as Sarah' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Unable to load groups');
    expect(alert).toHaveTextContent('Failed to load groups. Please check your backend connection.');
  });

  it('still shows the group when its details fail to load', async () => {
    signedIn();
    vi.spyOn(api, 'fetchGroup').mockRejectedValue(new Error('boom'));
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Apartment 4B', level: 1 })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('No expenses yet')).toBeInTheDocument());
  });

  it('cancels switching users', async () => {
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: 'Switch user' }));
    const dialog = await screen.findByRole('dialog', { name: 'Switch user' });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog', { name: 'Switch user' })).not.toBeInTheDocument();
  });
});

describe('App group dialogs', () => {
  it('creates a group, selects it, and closes the dialog', async () => {
    await renderSignedIn();
    const created = { id: 3, name: 'Boston Trip', members: ['Sarah', 'Anna'] };
    const create = vi.spyOn(api, 'createGroup').mockResolvedValue(created);

    fireEvent.click(screen.getByRole('button', { name: 'Create a group' }));
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Boston Trip' } });
    fireEvent.change(screen.getByLabelText('Group members (optional)'), { target: { value: 'Anna' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create group' }));

    expect(await within(groupNav()).findByRole('button', { name: /Boston Trip/ })).toHaveAttribute('aria-current', 'page');
    expect(create).toHaveBeenCalledWith('Boston Trip', ['Anna']);
    expect(screen.queryByRole('dialog', { name: 'Create a group' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Boston Trip', level: 1 })).toBeInTheDocument();
  });

  it('does not list a group twice if the server returns one already shown', async () => {
    await renderSignedIn();
    vi.spyOn(api, 'createGroup').mockResolvedValue(groups[1]);

    fireEvent.click(screen.getByRole('button', { name: 'Create a group' }));
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Weekend trip' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create group' }));

    await waitFor(() => {
      expect(within(groupNav()).getByRole('button', { name: /Weekend trip/ })).toHaveAttribute('aria-current', 'page');
    });
    expect(within(groupNav()).getAllByRole('button')).toHaveLength(2);
  });

  it('adds a member from the Friends list and from the group page', async () => {
    await renderSignedIn();
    const updated = { ...groups[0], members: [...groups[0].members, 'Anna'] };
    const add = vi.spyOn(api, 'addGroupMember').mockResolvedValue(updated);

    fireEvent.click(screen.getByRole('button', { name: 'Add friend' }));
    const addDialog = screen.getByRole('dialog', { name: 'Add member to Apartment 4B' });
    fireEvent.change(within(addDialog).getByLabelText('Member name'), { target: { value: 'Anna' } });
    fireEvent.click(within(addDialog).getByRole('button', { name: 'Add member' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Add member to/ })).not.toBeInTheDocument();
    });
    expect(add).toHaveBeenCalledWith(1, 'Anna');
    expect(screen.getByText('4 members')).toBeInTheDocument();

    // The group page's button opens the same dialog; Cancel closes it.
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
    const dialog = screen.getByRole('dialog', { name: 'Add member to Apartment 4B' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: /Add member to/ })).not.toBeInTheDocument();
  });
});

describe('App expense details and settle up', () => {
  it('opens expense details, closes them, and refreshes the group after an edit', async () => {
    await renderSignedIn();
    vi.spyOn(api, 'fetchExpenseDetails').mockResolvedValue(expense);
    const update = vi.spyOn(api, 'updateExpense').mockResolvedValue({ ok: true });

    fireEvent.click(screen.getByRole('button', { name: 'View Pizza expense details' }));
    await screen.findByRole('dialog', { name: 'Expense details' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    expect(screen.queryByRole('dialog', { name: 'Expense details' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'View Pizza expense details' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit expense' }));
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Pizza night' } });
    const groupLoads = api.fetchGroup.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Expense details' })).not.toBeInTheDocument();
    });
    expect(update).toHaveBeenCalledWith(1, 11, expect.objectContaining({ description: 'Pizza night' }));
    expect(api.fetchGroup.mock.calls.length).toBeGreaterThan(groupLoads);
  });

  it('closes the settle up dialog', async () => {
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: 'Settle up' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settle up' });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));

    expect(screen.queryByRole('dialog', { name: 'Settle up' })).not.toBeInTheDocument();
  });
});


describe('App deletion and removal wiring', () => {
  async function deletePizza() {
    await renderSignedIn();
    vi.spyOn(api, 'fetchExpenseDetails').mockResolvedValue({ ...expense, createdBy: 'Sarah' });
    const del = vi.spyOn(api, 'deleteExpense').mockImplementation(async () => {
      api.fetchGroupExpenses.mockResolvedValue([]);
      return { ok: true };
    });
    fireEvent.click(screen.getByRole('button', { name: 'View Pizza expense details' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete expense' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete expense' })).getByRole('button', { name: 'Delete expense' }));
    await screen.findByText('Expense deleted.');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'View Pizza expense details' })).not.toBeInTheDocument());
    expect(del).toHaveBeenCalledWith(1, 11);
  }

  it('undoes deletion and reloads the restored expense', async () => {
    const restore = vi.spyOn(api, 'restoreExpense').mockImplementation(async () => {
      api.fetchGroupExpenses.mockResolvedValue([expense]);
      return { ok: true };
    });
    await deletePizza();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByRole('button', { name: 'View Pizza expense details' });
    expect(restore).toHaveBeenCalledWith(1, 11);
    expect(screen.queryByText('Expense deleted.')).not.toBeInTheDocument();
  });

  it('shows a failed undo and allows dismissal without restoring', async () => {
    const restore = vi.spyOn(api, 'restoreExpense').mockRejectedValue(new Error('Cannot restore'));
    await deletePizza();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Cannot restore')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Expense deleted.')).not.toBeInTheDocument();
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('reloads available groups after leaving', async () => {
    await renderSignedIn();
    const leave = vi.spyOn(api, 'leaveGroup').mockImplementation(async () => {
      api.fetchGroups.mockResolvedValue([groups[1]]);
      return { ok: true };
    });
    fireEvent.click(screen.getByRole('button', { name: 'Group settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave group' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Leave group' })).getByRole('button', { name: 'Leave group' }));
    await screen.findByRole('heading', { level: 1, name: 'Weekend trip' });
    expect(leave).toHaveBeenCalledWith(1);
    expect(within(groupNav()).queryByRole('button', { name: /Apartment 4B/ })).not.toBeInTheDocument();
  });
});
