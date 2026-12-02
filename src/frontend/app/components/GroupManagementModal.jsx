
import { useState } from 'react';

import {
  createGroup,
  addGroupMember,
  removeGroupMember,
  leaveGroup,
  deleteGroup,
} from '../api';

export default function GroupManagementModal({
  mode,
  group,
  onClose,
  onSuccess,
  currentUser,
  onGroupRemoved,
}) {
  const isCreating = mode === 'create';

  const [groupName, setGroupName] = useState('');
  const [memberInput, setMemberInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState(null);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');

    const name = groupName.trim();
    const member = memberInput.trim();

    if (isCreating && !name) {
      setError('Please enter a group name.');
      return;
    }

    if (!isCreating && !member) {
      setError('Please enter a member name.');
      return;
    }

    setSaving(true);

    try {
      let result;

      if (isCreating) {
        const members = memberInput
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean);

        result = await createGroup(name, members);
      } else {
        result = await addGroupMember(
          group.id,
          member,
        );
      }

      await onSuccess(result);
    } catch (err) {
      setError(
        err.message || 'Unable to save changes.',
      );
    } finally {
      setSaving(false);
    }
  };

  async function manage() {
    if (saving || !confirmation) return;
    const { action, name } = confirmation;
    setSaving(true);
    setError('');
    try {
      if (action === 'remove') {
        await onSuccess(await removeGroupMember(group.id, name));
      } else {
        await (action === 'leave' ? leaveGroup(group.id) : deleteGroup(group.id));
        await onGroupRemoved();
      }
      setConfirmation(null);
    } catch (err) { setError(err.message || 'Unable to update group.'); }
    finally { setSaving(false); }
  }

  if (mode === 'manage') {
    const action = confirmation?.action;
    const title = action === 'remove' ? 'Remove member' : action === 'leave' ? 'Leave group' : action === 'delete' ? 'Delete group' : 'Group settings';
    const message = action === 'remove' ? `Remove ${confirmation.name} from ${group.name}? Their balance must be settled. Historical expenses will remain.` :
      action === 'leave' ? `Leave ${group.name}? Your balance must be settled. If you are the owner, ownership passes to the next member.` :
      `Delete ${group.name} for everyone? All balances must be settled. Historical records will be archived.`;
    return (
      <div className="modalback open" onMouseDown={e => { if(e.target === e.currentTarget && !saving) { if(confirmation) setConfirmation(null); else onClose(); } }}>
        <div className="modal" role="dialog" aria-modal="true" aria-label={title} onKeyDown={e => { if(e.key === 'Escape' && !saving) { if(confirmation) setConfirmation(null); else onClose(); } }}>
          <div className="modalhead"><span>{title}</span><button className="close" type="button" onClick={() => { if(confirmation) setConfirmation(null); else onClose(); }} disabled={saving} aria-label="Close modal">×</button></div>
          <div className="modalbody">
            {confirmation ? <>
              <h3>{title}?</h3><p style={{lineHeight:1.6}}>{message}</p>
              {error && <p role="alert" className="name-picker-error">{error}</p>}
              <div style={{display:'flex', gap:10, justifyContent:'flex-end'}}>
                <button type="button" className="btn-cancel" autoFocus disabled={saving} onClick={() => {setConfirmation(null);setError('');}}>Cancel</button>
                <button type="button" className="primary" style={{background:'#b91c1c',color:'#fff'}} disabled={saving} onClick={manage}>{saving ? 'Working...' : title}</button>
              </div>
            </> : <>
              <h3>{group.name}</h3><h4>Members</h4>
              {group.members.map(name => <div key={name} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'8px 0'}}>
                <span>{name}{name === currentUser ? ' (you)' : ''}{name === group.owner ? ' · Owner' : ''}</span>
                {group.owner === currentUser && name !== currentUser && <button type="button" className="btn-cancel" style={{color:'#b91c1c'}} onClick={() => {setError('');setConfirmation({action:'remove',name});}}>Remove</button>}
              </div>)}
              <hr style={{border:0,borderTop:'1px solid #ddd',margin:'16px 0'}}/>
              <button type="button" className="btn-cancel" onClick={() => {setError('');setConfirmation({action:'leave'});}}>Leave group</button>
              {group.owner === currentUser && <button type="button" className="btn-cancel" style={{color:'#b91c1c',marginLeft:8}} onClick={() => {setError('');setConfirmation({action:'delete'});}}>Delete group</button>}
            </>}
          </div>
        </div>
      </div>
    );
  }

  const title = isCreating
    ? 'Create a group'
    : `Add member to ${group?.name}`;

  const fieldStyle = {
    width: '100%',
    boxSizing: 'border-box',
    padding: '11px 12px',
    border: '1px solid #d1d5db',
    borderRadius: '5px',
    fontSize: '14px',
  };

  const labelStyle = {
    display: 'block',
    marginBottom: '7px',
    color: '#444',
    fontSize: '13px',
    fontWeight: 600,
  };

  return (
    <div
      className="modalback open"
      onClick={(event) => {
        if (
          event.target === event.currentTarget &&
          !saving
        ) {
          onClose();
        }
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          maxWidth: '480px',
        }}
      >
        <div className="modalhead">
          <span>{title}</span>

          <button
            type="button"
            className="close"
            aria-label="Close modal"
            disabled={saving}
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="modalbody"
          style={{
            gap: '18px',
          }}
        >
          {isCreating && (
            <div>
              <label
                htmlFor="group-management-name"
                style={labelStyle}
              >
                Group name
              </label>

              <input
                id="group-management-name"
                className="field"
                style={fieldStyle}
                value={groupName}
                maxLength={100}
                autoFocus
                onChange={(event) => {
                  setGroupName(event.target.value);
                }}
                placeholder="e.g. Boston Trip"
                disabled={saving}
              />
            </div>
          )}

          <div>
            <label
              htmlFor="group-management-members"
              style={labelStyle}
            >
              {isCreating
                ? 'Group members (optional)'
                : 'Member name'}
            </label>

            <input
              id="group-management-members"
              className="field"
              style={fieldStyle}
              value={memberInput}
              autoFocus={!isCreating}
              onChange={(event) => {
                setMemberInput(event.target.value);
              }}
              placeholder={
                isCreating
                  ? 'Anna, Ben, Cara'
                  : 'e.g. Anna'
              }
              disabled={saving}
            />

            <p
              style={{
                fontSize: '12px',
                color: '#888',
                lineHeight: 1.5,
                marginBottom: 0,
              }}
            >
              {isCreating
                ? "Separate names with commas. You'll automatically be included."
                : "The new member will appear in the group's expense-splitting options."}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="name-picker-error"
              style={{
                marginBottom: 0,
              }}
            >
              {error}
            </div>
          )}

          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              alignItems: 'center',
              gap: '10px',
              paddingTop: '6px',
            }}
          >
            <button
              type="button"
              className="btn-cancel"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>

            <button
              type="submit"
              className="primary"
              disabled={saving}
            >
              {saving
                ? 'Saving...'
                : isCreating
                ? 'Create group'
                : 'Add member'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
