
const BASE_URL = '';

async function request(path, options = {}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
    ...options,
  });

  if (!response.ok) {
    let errorDetail = `Request failed with status ${response.status}`;

    try {
      const data = await response.json();

      if (data && data.detail) {
        errorDetail = data.detail;
      }
    } catch {
      // Non-JSON response.
    }

    const error = new Error(errorDetail);
    error.status = response.status;

    throw error;
  }

  return response.json();
}

export async function fetchAvailableNames() {
  return request('/api/session/names');
}

export async function fetchSession() {
  return request('/api/session');
}

export async function login(name) {
  return request('/api/session', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
}

export async function logout() {
  return request('/api/session', {
    method: 'DELETE',
  });
}

export async function fetchGroups() {
  return request('/api/groups');
}

export async function fetchGroup(id) {
  return request(`/api/groups/${id}`);
}

export async function fetchGroupBalances(id) {
  return request(`/api/groups/${id}/balances`);
}

export async function sendChatMessage({
  groupId,
  conversationId,
  message,
}) {
  return request('/api/chat', {
    method: 'POST',
    body: JSON.stringify({
      groupId,
      conversationId,
      message,
    }),
  });
}

export async function fetchConversation(conversationId) {
  return request(`/api/conversations/${conversationId}`);
}

export async function confirmExpense(conversationId) {
  return request(
    `/api/conversations/${conversationId}/confirm`,
    {
      method: 'POST',
    },
  );
}

export async function fetchGroupExpenses(id) {
  return request(`/api/groups/${id}/expenses`);
}


export async function fetchExpenseDetails(groupId, expenseId) {
  return request(`/api/groups/${groupId}/expenses/${expenseId}`);
}

export async function updateExpense(groupId, expenseId, payload) {
  return request(`/api/groups/${groupId}/expenses/${expenseId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

// Send the amount as a string for exact parsing.
export async function createManualExpense(
  groupId,
  {
    description,
    amount,
    paidBy,
    splitBetween,
  },
) {
  return request(`/api/groups/${groupId}/expenses/manual`, {
    method: 'POST',
    body: JSON.stringify({
      description,
      amount,
      paidBy,
      splitBetween,
    }),
  });
}

// Create a new group with optional members.
export async function createGroup(name, members = []) {
  return request('/api/groups', {
    method: 'POST',
    body: JSON.stringify({
      name,
      members,
    }),
  });
}

// Add a person to an existing group.
export async function addGroupMember(groupId, name) {
  return request(`/api/groups/${groupId}/members`, {
    method: 'POST',
    body: JSON.stringify({
      name,
    }),
  });
}

// Settle up (#46). Amounts are integer cents. Only the person being
// paid can record a payment; expectedOutstandingCents is the amount
// the form showed, so a stale form is rejected (409).
export async function recordSettlement(
  groupId,
  { from, to, cents, expectedOutstandingCents },
) {
  return request(`/api/groups/${groupId}/settlements`, {
    method: 'POST',
    body: JSON.stringify({
      from,
      to,
      cents,
      expectedOutstandingCents,
    }),
  });
}

export async function fetchSettlements(groupId) {
  return request(`/api/groups/${groupId}/settlements`);
}

// In-app reminder of what `to` currently owes the signed-in user.
export async function sendReminder(groupId, to) {
  return request(`/api/groups/${groupId}/reminders`, {
    method: 'POST',
    body: JSON.stringify({ to }),
  });
}

export async function fetchNotifications() {
  return request('/api/notifications');
}

export async function markNotificationRead(notificationId) {
  return request(`/api/notifications/${notificationId}/read`, {
    method: 'POST',
  });
}


export async function deleteExpense(groupId, expenseId) {
  return request(`/api/groups/${groupId}/expenses/${expenseId}`, { method: 'DELETE' });
}

export async function restoreExpense(groupId, expenseId) {
  return request(`/api/groups/${groupId}/expenses/${expenseId}/restore`, { method: 'POST' });
}

export async function fetchDeletedExpenses(groupId) {
  return request(`/api/groups/${groupId}/deleted-expenses`);
}


export async function removeGroupMember(groupId, name) {
  return request(`/api/groups/${groupId}/members/${encodeURIComponent(name)}`, { method: 'DELETE' });
}
export async function leaveGroup(groupId) {
  return request(`/api/groups/${groupId}/leave`, { method: 'POST' });
}
export async function deleteGroup(groupId) {
  return request(`/api/groups/${groupId}`, { method: 'DELETE' });
}
