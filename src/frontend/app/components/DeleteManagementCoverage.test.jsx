import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as api from '../api';
import DeletedExpenses from './DeletedExpenses';
import GroupManagementModal from './GroupManagementModal';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const item = { id: 7, description: 'Dinner', totalCents: 3000, createdBy: 'Sarah', deleted_by: 'Sarah', deleted_at: '2026-12-01' };
const group = { id: 1, name: 'Apartment', owner: 'Sarah', members: ['Sarah', 'Kayla'] };
const button = name => screen.getByRole('button', { name, exact: true });
const click = name => fireEvent.click(button(name));

function deleted(items = [item]) {
  vi.spyOn(api, 'fetchDeletedExpenses').mockResolvedValue(items);
  const onChanged = vi.fn().mockResolvedValue(undefined);
  render(<DeletedExpenses groupId={1} currentUser="Sarah" onChanged={onChanged} />);
  click('Deleted expenses');
  return onChanged;
}

describe('Deleted expenses recovery', () => {
  it('shows loading, empty state and closes from keyboard or button', async () => {
    deleted([]);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    await screen.findByText('No deleted expenses.');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    click('Deleted expenses');
    await screen.findByText('No deleted expenses.');
    click('Close');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('only permits creator restoration and supports cancel, close and Escape', async () => {
    deleted([item, { ...item, id: 8, description: 'Taxi', createdBy: 'Kayla' }]);
    await screen.findByText(/Taxi/);
    expect(screen.getAllByRole('button', { name: 'Restore', exact: true })).toHaveLength(1);
    const restore = vi.spyOn(api, 'restoreExpense');
    click('Restore');
    click('Cancel');
    click('Restore');
    click('Close');
    click('Restore');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(restore).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Deleted expenses' })).toBeInTheDocument();
  });

  it('restores an expense and refreshes its group', async () => {
    const onChanged = deleted();
    const restore = vi.spyOn(api, 'restoreExpense').mockResolvedValue({ ok: true });
    await screen.findByText(/Dinner/);
    click('Restore');
    click('Restore expense');
    await screen.findByText('No deleted expenses.');
    expect(restore).toHaveBeenCalledWith(1, 7);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('displays restore and fetch errors', async () => {
    const onChanged = deleted();
    const restore = vi.spyOn(api, 'restoreExpense').mockRejectedValue(new Error('Outstanding balance'));
    await screen.findByText(/Dinner/);
    click('Restore');
    click('Restore expense');
    expect(await screen.findByRole('alert')).toHaveTextContent('Outstanding balance');
    expect(onChanged).not.toHaveBeenCalled();
    click('Cancel');
    click('Close');
    api.fetchDeletedExpenses.mockRejectedValue(new Error('Cannot load'));
    click('Deleted expenses');
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot load');
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('closes either modal by clicking its backdrop', async () => {
    deleted();
    await screen.findByText(/Dinner/);
    click('Restore');
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement);
    expect(screen.getByRole('dialog', { name: 'Deleted expenses' })).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

function manage(currentUser = 'Sarah') {
  const callbacks = { onClose: vi.fn(), onSuccess: vi.fn(), onGroupRemoved: vi.fn() };
  render(<GroupManagementModal mode="manage" group={group} currentUser={currentUser} {...callbacks} />);
  return callbacks;
}

describe('Group management actions', () => {
  it('restricts removal and deletion to owners', () => {
    manage('Kayla');
    expect(screen.queryByRole('button', { name: 'Remove', exact: true })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete group' })).not.toBeInTheDocument();
    expect(button('Leave group')).toBeEnabled();
  });

  it('removes another member after confirmation', async () => {
    const cb = manage();
    const updated = { ...group, members: ['Sarah'] };
    const remove = vi.spyOn(api, 'removeGroupMember').mockResolvedValue(updated);
    click('Remove');
    click('Cancel');
    expect(remove).not.toHaveBeenCalled();
    click('Remove');
    click('Remove member');
    await waitFor(() => expect(cb.onSuccess).toHaveBeenCalledWith(updated));
    expect(remove).toHaveBeenCalledWith(1, 'Kayla');
    await screen.findByRole('dialog', { name: 'Group settings' });
  });

  it.each([['Leave group', 'leaveGroup'], ['Delete group', 'deleteGroup']])('confirms %s and notifies the parent', async (action, method) => {
    const cb = manage();
    const call = vi.spyOn(api, method).mockResolvedValue({ ok: true });
    click(action);
    click(action);
    await waitFor(() => expect(cb.onGroupRemoved).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(1);
  });

  it('surfaces errors and supports dismissal without executing an action', async () => {
    const cb = manage();
    vi.spyOn(api, 'deleteGroup').mockRejectedValue(new Error('Settle balances first'));
    click('Delete group');
    click('Delete group');
    expect(await screen.findByRole('alert')).toHaveTextContent('Settle balances first');
    expect(cb.onGroupRemoved).not.toHaveBeenCalled();
    click('Cancel');
    click('Leave group');
    click('Close modal');
    click('Remove');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    click('Remove');
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement);
    expect(screen.getByRole('dialog', { name: 'Group settings' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(cb.onClose).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement);
    click('Close modal');
    expect(cb.onClose).toHaveBeenCalledTimes(3);
  });
});
