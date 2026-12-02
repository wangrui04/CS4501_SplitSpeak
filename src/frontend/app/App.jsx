
import { useState, useEffect, useCallback } from 'react';

import Header from './components/Header';
import Sidebar from './components/Sidebar';
import GroupView from './components/GroupView';
import RightSidebar from './components/RightSidebar';
import LoadingSpinner from './components/LoadingSpinner';
import ErrorMessage from './components/ErrorMessage';
import NamePicker from './components/NamePicker';
import AddExpenseModal from './components/AddExpenseModal';
import GroupManagementModal from './components/GroupManagementModal';
import ExpenseDetailsModal from './components/ExpenseDetailsModal';
import SettleUpModal from './components/SettleUpModal';
import RemindersInbox from './components/RemindersInbox';

import {
  fetchGroups,
  fetchGroup,
  fetchGroupExpenses,
  restoreExpense,
  fetchNotifications,
  fetchSession,
  fetchSettlements,
  login,
  logout,
  markNotificationRead,
} from './api';

import './App.css';

// Keep the selected group if it is still listed, else pick the first.
function keepOrFirstGroupId(previous, availableGroups) {
  if (
    previous !== null &&
    availableGroups.some((group) => group.id === previous)
  ) {
    return previous;
  }

  return availableGroups.length > 0 ? availableGroups[0].id : null;
}

export default function App() {
  const [currentUser, setCurrentUser] = useState(null);
  const [groups, setGroups] = useState([]);
  const [selectedGroupId, setSelectedGroupId] = useState(null);

  const [details, setDetails] = useState(null);
  const [expenses, setExpenses] = useState([]);
  const [refreshKey, setRefreshKey] = useState(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [isSwitchingUser, setIsSwitchingUser] = useState(false);
  const [isAddExpenseOpen, setIsAddExpenseOpen] = useState(false);
  const [groupModalMode, setGroupModalMode] = useState(null);
  const [selectedExpenseId, setSelectedExpenseId] = useState(null);
  const [deletedNotice, setDeletedNotice] = useState(null);
  const [undoError, setUndoError] = useState('');
  const [undoBusy, setUndoBusy] = useState(false);

  const [isSettleUpOpen, setIsSettleUpOpen] = useState(false);
  // Tagged with its group so another group's list never shows.
  const [settlements, setSettlements] = useState({ groupId: null, list: [] });
  const [notifications, setNotifications] = useState([]);
  const [isRemindersOpen, setIsRemindersOpen] = useState(false);

  const loadUserGroups = useCallback(async () => {
    setError(null);

    try {
      const groupsList = await fetchGroups();
      const availableGroups = groupsList || [];

      setGroups(availableGroups);

      setSelectedGroupId((previous) =>
        keepOrFirstGroupId(previous, availableGroups)
      );
    } catch (err) {
      setError(
        err.message ||
        'Failed to load groups. Please check your backend connection.'
      );
    }
  }, []);

  useEffect(() => {
    let ignore = false;

    async function initSession() {
      try {
        const session = await fetchSession();

        if (!ignore && session && session.name) {
          setCurrentUser(session.name);

          const groupsList = await fetchGroups();

          if (!ignore) {
            const availableGroups = groupsList || [];

            setGroups(availableGroups);

            setSelectedGroupId((previous) =>
              keepOrFirstGroupId(previous, availableGroups)
            );
          }
        } else if (!ignore) {
          setCurrentUser(null);
        }
      } catch (err) {
        if (!ignore) {
          if (err && err.status === 401) {
            setCurrentUser(null);
          } else {
            try {
              const check = await fetchSession();

              if (check && check.name) {
                setCurrentUser(check.name);
                setError(
                  err.message || 'Failed to load groups.'
                );
              } else {
                setCurrentUser(null);
              }
            } catch {
              setCurrentUser(null);
            }
          }
        }
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    }

    initSession();

    return () => {
      ignore = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedGroupId || !currentUser) {
      setDetails(null);
      setExpenses([]);
      return;
    }

    let isMounted = true;

    Promise.all([
      fetchGroup(selectedGroupId),
      fetchGroupExpenses(selectedGroupId),
    ])
      .then(([groupDetails, groupExpenses]) => {
        if (isMounted) {
          setDetails(groupDetails || null);
          setExpenses(groupExpenses || []);
        }
      })
      .catch(() => {
        if (isMounted) {
          setDetails(null);
          setExpenses([]);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [selectedGroupId, currentUser, refreshKey]);

  // Payment history and reminders load separately from the group, so
  // a failure here never blanks the group page.
  useEffect(() => {
    // Signing out clears this list; GroupView ignores a stale one.
    if (!selectedGroupId || !currentUser) return undefined;

    let isMounted = true;

    Promise.resolve()
      .then(() => fetchSettlements(selectedGroupId))
      .then((list) => {
        if (isMounted) {
          setSettlements({ groupId: selectedGroupId, list: list || [] });
        }
      })
      .catch(() => {
        if (isMounted) {
          setSettlements({ groupId: selectedGroupId, list: [] });
        }
      });

    return () => {
      isMounted = false;
    };
  }, [selectedGroupId, currentUser, refreshKey]);

  useEffect(() => {
    // Signing out clears the inbox.
    if (!currentUser) return undefined;

    let isMounted = true;

    Promise.resolve()
      .then(() => fetchNotifications())
      .then((list) => {
        if (isMounted) setNotifications(list || []);
      })
      .catch(() => {
        if (isMounted) setNotifications([]);
      });

    return () => {
      isMounted = false;
    };
  }, [currentUser, refreshKey]);

  const handleMarkRead = async (notificationId) => {
    try {
      await markNotificationRead(notificationId);
      const readAt = new Date().toISOString();
      setNotifications((previous) =>
        previous.map((note) =>
          note.id === notificationId ? { ...note, readAt } : note
        )
      );
    } catch {
      // Leave it unread; the button stays available.
    }
  };

  const closeReminders = useCallback(() => setIsRemindersOpen(false), []);

  const refreshExpenses = useCallback(async () => {
    // Unreachable today: the details modal that calls this only renders
    // while a group is selected. Kept as a guard.
    /* v8 ignore next -- @preserve */
    if (!selectedGroupId) return;

    const [groupDetails, groupExpenses] = await Promise.all([
      fetchGroup(selectedGroupId),
      fetchGroupExpenses(selectedGroupId),
    ]);

    setDetails(groupDetails || null);
    setExpenses(groupExpenses || []);
    setRefreshKey((key) => key + 1);
  }, [selectedGroupId]);

  const handleLogin = async (name) => {
    const session = await login(name);

    setCurrentUser(session.name);
    setIsSwitchingUser(false);
    setError(null);

    await loadUserGroups();
    setRefreshKey((key) => key + 1);
  };

  const handleLogout = async () => {
    try {
      await logout();
    } catch {
      // Clear local state even if logout fails.
    }

    setCurrentUser(null);
    setGroups([]);
    setSelectedGroupId(null);
    setDetails(null);
    setExpenses([]);
    setIsSwitchingUser(false);
    setIsAddExpenseOpen(false);
    setSelectedExpenseId(null);
    setGroupModalMode(null);
    setIsSettleUpOpen(false);
    setIsRemindersOpen(false);
    setSettlements({ groupId: null, list: [] });
    setNotifications([]);
    setError(null);
  };

  const handleSwitchUser = () => {
    setIsSwitchingUser(true);
  };

  const handleGroupCreated = async (newGroup) => {
    setGroups((previous) => {
      if (
        previous.some((group) => group.id === newGroup.id)
      ) {
        return previous;
      }

      return [...previous, newGroup];
    });

    setSelectedGroupId(newGroup.id);
    setSelectedExpenseId(null);
    setDetails(null);
    setExpenses([]);
    setRefreshKey((key) => key + 1);
    setGroupModalMode(null);
  };

  const handleMemberAdded = async (updatedGroup) => {
    setGroups((previous) =>
      previous.map((group) =>
        group.id === updatedGroup.id
          ? updatedGroup
          : group
      )
    );

    setRefreshKey((key) => key + 1);
    setGroupModalMode(null);
  };

  const selectGroup = (id) => {
    setSelectedGroupId(id);
    setSelectedExpenseId(null);
  };

  const activeGroup =
    groups.find(
      (group) => group.id === selectedGroupId
    ) || null;

  return (
    <div className="app-container">
      <Header
        currentUser={currentUser}
        onSwitchUser={
          currentUser ? handleSwitchUser : undefined
        }
        onSignOut={
          currentUser ? handleLogout : undefined
        }
        unreadReminders={
          notifications.filter((note) => !note.readAt).length
        }
        onOpenReminders={
          currentUser
            ? () => setIsRemindersOpen((open) => !open)
            : undefined
        }
        onCloseReminders={closeReminders}
        remindersPanel={
          currentUser && isRemindersOpen ? (
            <RemindersInbox
              notifications={notifications}
              onMarkRead={handleMarkRead}
              onClose={closeReminders}
            />
          ) : null
        }
      />

      {loading ? (
        <LoadingSpinner message="Loading application..." />
      ) : !currentUser ? (
        <NamePicker onSelectUser={handleLogin} />
      ) : error ? (
        <ErrorMessage
          title="Unable to load groups"
          message={error}
          onRetry={loadUserGroups}
        />
      ) : (
        <>
          <div className="layout">
            <Sidebar
              groups={groups}
              selectedGroupId={selectedGroupId}
              onSelectGroup={selectGroup}
              friends={activeGroup?.members}
              currentUser={currentUser}
              onCreateGroup={() =>
                setGroupModalMode('create')
              }
              onAddFriend={() =>
                setGroupModalMode('add-member')
              }
            />

            <GroupView
              group={activeGroup}
              summary={
                details?.id === selectedGroupId
                  ? details.summary
                  : undefined
              }
              expenses={
                details?.id === selectedGroupId
                  ? expenses
                  : []
              }
              currentUser={currentUser}
              onAddExpense={() =>
                setIsAddExpenseOpen(true)
              }
              onAddMember={() =>
                setGroupModalMode('add-member')
              }
              onSettleUp={() => setIsSettleUpOpen(true)}
              onExpenseClick={(expense) =>
                setSelectedExpenseId(expense.id)
              }
            />

            <RightSidebar
              groupId={activeGroup?.id}
              currentUser={currentUser}
              onExpensesChanged={refreshExpenses}
              onManageGroup={activeGroup ? () => setGroupModalMode('manage') : undefined}
              settlements={
                details?.id === selectedGroupId &&
                settlements.groupId === selectedGroupId
                  ? settlements.list
                  : undefined
              }
              balances={
                details?.id === selectedGroupId
                  ? details.balances
                  : []
              }
            />
          </div>

          {deletedNotice && deletedNotice.groupId === selectedGroupId && deletedNotice.user === currentUser && (
            <div role="status" style={{ position:'fixed', bottom:20, right:20, zIndex:1000, background:'#fff', border:'1px solid #cce8df', borderLeft:'4px solid #1db99b', padding:'14px 16px', borderRadius:10, boxShadow:'0 6px 24px rgba(30,70,60,0.14)', maxWidth:'calc(100vw - 40px)', boxSizing:'border-box' }}>
              <div style={{display:'flex', alignItems:'center', gap:12, flexWrap:'wrap'}}>
                <span style={{display:'flex', alignItems:'center', gap:8, color:'#34413e', fontWeight:600}}>
                  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#139a7c" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>
                  Expense deleted.
                </span>
                <button type="button" className="teal" disabled={undoBusy} style={{padding:'7px 13px', borderRadius:5, fontWeight:600}} onClick={async () => {
                  setUndoBusy(true);
                  try { await restoreExpense(deletedNotice.groupId, deletedNotice.expense.id); setDeletedNotice(null); await refreshExpenses(); }
                  catch (err) { setUndoError(err.message); }
                  finally { setUndoBusy(false); }
                }}>{undoBusy ? 'Restoring...' : 'Undo'}</button>
                <button type="button" disabled={undoBusy} onClick={() => setDeletedNotice(null)} style={{padding:'7px 12px', border:'1px solid #d5dedb', background:'#fff', color:'#647e73', borderRadius:5, fontWeight:600, cursor:undoBusy?'default':'pointer'}}>Dismiss</button>
              </div>
              {undoError && <p role="alert" style={{color:'#b91c1c', margin:'10px 0 0', fontSize:13}}>{undoError}</p>}
            </div>
          )}
          {isAddExpenseOpen && (
            <AddExpenseModal
              isOpen={isAddExpenseOpen}
              onClose={() =>
                setIsAddExpenseOpen(false)
              }
              group={activeGroup}
              currentUser={currentUser}
              onExpenseConfirmed={() =>
                setRefreshKey((key) => key + 1)
              }
            />
          )}

          {isSettleUpOpen && (
            <SettleUpModal
              isOpen={isSettleUpOpen}
              onClose={() => setIsSettleUpOpen(false)}
              group={
                activeGroup && {
                  ...activeGroup,
                  // Undefined until loaded, so the dialog can say so.
                  transfers:
                    details?.id === selectedGroupId
                      ? details.transfers || []
                      : undefined,
                }
              }
              currentUser={currentUser}
              onRecorded={() => setRefreshKey((key) => key + 1)}
            />
          )}


          {selectedExpenseId !== null && activeGroup && (
            <ExpenseDetailsModal
              key={`${selectedGroupId}-${selectedExpenseId}`}
              group={activeGroup}
              expenseId={selectedExpenseId}
              currentUser={currentUser}
              onDeleted={(expense) => { setUndoError(''); setDeletedNotice({ groupId: selectedGroupId, expense, user: currentUser }); }}
              onClose={() => setSelectedExpenseId(null)}
              onSaved={refreshExpenses}
            />
          )}

          {groupModalMode && (
            <GroupManagementModal
              mode={groupModalMode}
              group={activeGroup}
              currentUser={currentUser}
              onGroupRemoved={async () => { setGroupModalMode(null); setSelectedExpenseId(null); setDetails(null); setExpenses([]); await loadUserGroups(); setRefreshKey(key => key + 1); }}
              onClose={() =>
                setGroupModalMode(null)
              }
              onSuccess={
                groupModalMode === 'create'
                  ? handleGroupCreated
                  : handleMemberAdded
              }
            />
          )}

          {isSwitchingUser && (
            <NamePicker
              isModal
              currentUserName={currentUser}
              onSelectUser={handleLogin}
              onCancel={() =>
                setIsSwitchingUser(false)
              }
            />
          )}
        </>
      )}
    </div>
  );
}
