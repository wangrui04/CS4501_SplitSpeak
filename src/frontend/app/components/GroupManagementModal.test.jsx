import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import GroupManagementModal from './GroupManagementModal';
import * as api from '../api';

const group = { id: 3, name: 'Apartment 4B', members: ['Sarah', 'Kayla'] };

function renderModal(props = {}) {
  const onClose = vi.fn();
  const onSuccess = vi.fn().mockResolvedValue(undefined);
  const utils = render(
    <GroupManagementModal
      mode="create"
      group={group}
      onClose={onClose}
      onSuccess={onSuccess}
      {...props}
    />
  );
  return { ...utils, onClose, onSuccess };
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: /create group|add member/i }));
}

describe('GroupManagementModal: create a group', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('requires a group name', () => {
    const create = vi.spyOn(api, 'createGroup');
    renderModal();

    expect(screen.getByRole('dialog', { name: 'Create a group' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: '   ' } });
    submit();

    expect(screen.getByRole('alert')).toHaveTextContent('Please enter a group name.');
    expect(create).not.toHaveBeenCalled();
  });

  it('creates the group with comma-separated members', async () => {
    const created = { id: 9, name: 'Boston Trip', members: ['Sarah', 'Anna', 'Ben'] };
    const create = vi.spyOn(api, 'createGroup').mockResolvedValue(created);
    const { onSuccess } = renderModal();

    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: ' Boston Trip ' } });
    fireEvent.change(screen.getByLabelText('Group members (optional)'), {
      target: { value: 'Anna, , Ben ,' },
    });
    submit();

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(created));
    expect(create).toHaveBeenCalledWith('Boston Trip', ['Anna', 'Ben']);
  });

  it('shows the server error, or a fallback message', async () => {
    vi.spyOn(api, 'createGroup')
      .mockRejectedValueOnce(new Error('A group with this name already exists'))
      .mockRejectedValueOnce(new Error(''));
    const { onSuccess } = renderModal();
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Home' } });

    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('A group with this name already exists');

    submit();
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Unable to save changes.');
    });
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('disables closing while saving', async () => {
    let finish;
    vi.spyOn(api, 'createGroup').mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const { onClose, container } = renderModal();
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Home' } });

    submit();

    expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Close modal' })).toBeDisabled();
    fireEvent.click(container.querySelector('.modalback'));
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => finish({ id: 1 }));
    expect(screen.getByRole('button', { name: 'Create group' })).toBeEnabled();
  });

  it('closes from the backdrop, the close button, and Cancel', () => {
    const { onClose, container } = renderModal();

    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(container.querySelector('.modalback'));
    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});

describe('GroupManagementModal: add a member', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('requires a member name', () => {
    const add = vi.spyOn(api, 'addGroupMember');
    renderModal({ mode: 'add-member' });

    expect(screen.getByRole('dialog', { name: 'Add member to Apartment 4B' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Group name')).not.toBeInTheDocument();
    submit();

    expect(screen.getByRole('alert')).toHaveTextContent('Please enter a member name.');
    expect(add).not.toHaveBeenCalled();
  });

  it('adds the member to the group', async () => {
    const updated = { ...group, members: [...group.members, 'Anna'] };
    const add = vi.spyOn(api, 'addGroupMember').mockResolvedValue(updated);
    const { onSuccess } = renderModal({ mode: 'add-member' });

    expect(screen.getByText(/appear in the group's expense-splitting options/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Member name'), { target: { value: ' Anna ' } });
    submit();

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(updated));
    expect(add).toHaveBeenCalledWith(3, 'Anna');
  });

  it('titles the dialog even before the group loads', () => {
    renderModal({ mode: 'add-member', group: null });
    expect(screen.getByRole('dialog', { name: 'Add member to undefined' })).toBeInTheDocument();
  });
});
