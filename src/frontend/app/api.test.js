import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as api from './api';

// Every API helper hits the right URL with the right method and body.

function okResponse(body = { ok: true }) {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

describe('api.js request helpers', () => {
  let fetchMock;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(okResponse());
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function lastCall() {
    const [url, options] = fetchMock.mock.calls.at(-1);
    return {
      url,
      method: options.method || 'GET',
      body: options.body === undefined ? undefined : JSON.parse(options.body),
      options,
    };
  }

  it.each([
    ['deleteExpense', [4, 7], '/api/groups/4/expenses/7', 'DELETE', undefined],
    ['restoreExpense', [4, 7], '/api/groups/4/expenses/7/restore', 'POST', undefined],
    ['fetchDeletedExpenses', [4], '/api/groups/4/deleted-expenses', 'GET', undefined],
    ['removeGroupMember', [4, 'Anna Lee'], '/api/groups/4/members/Anna%20Lee', 'DELETE', undefined],
    ['leaveGroup', [4], '/api/groups/4/leave', 'POST', undefined],
    ['deleteGroup', [4], '/api/groups/4', 'DELETE', undefined],
    ['fetchAvailableNames', [], '/api/session/names', 'GET', undefined],
    ['fetchSession', [], '/api/session', 'GET', undefined],
    ['login', ['Sarah'], '/api/session', 'POST', { name: 'Sarah' }],
    ['logout', [], '/api/session', 'DELETE', undefined],
    ['fetchGroups', [], '/api/groups', 'GET', undefined],
    ['fetchGroup', [4], '/api/groups/4', 'GET', undefined],
    ['fetchGroupBalances', [4], '/api/groups/4/balances', 'GET', undefined],
    [
      'sendChatMessage',
      [{ groupId: 4, conversationId: 12, message: 'hi' }],
      '/api/chat', 'POST', { groupId: 4, conversationId: 12, message: 'hi' },
    ],
    ['fetchConversation', [12], '/api/conversations/12', 'GET', undefined],
    ['confirmExpense', [12], '/api/conversations/12/confirm', 'POST', undefined],
    ['fetchGroupExpenses', [4], '/api/groups/4/expenses', 'GET', undefined],
    ['fetchExpenseDetails', [4, 7], '/api/groups/4/expenses/7', 'GET', undefined],
    ['updateExpense', [4, 7, { description: 'X' }], '/api/groups/4/expenses/7', 'PUT', { description: 'X' }],
    [
      'createManualExpense',
      [4, { description: 'Pizza', amount: '12.50', paidBy: 'Sarah', splitBetween: ['Sarah'] }],
      '/api/groups/4/expenses/manual', 'POST',
      { description: 'Pizza', amount: '12.50', paidBy: 'Sarah', splitBetween: ['Sarah'] },
    ],
    ['createGroup', ['Trip', ['Anna']], '/api/groups', 'POST', { name: 'Trip', members: ['Anna'] }],
    ['createGroup', ['Trip'], '/api/groups', 'POST', { name: 'Trip', members: [] }],
    ['addGroupMember', [4, 'Anna'], '/api/groups/4/members', 'POST', { name: 'Anna' }],
    [
      'recordSettlement',
      [4, { from: 'Kayla', to: 'Sarah', cents: 500, expectedOutstandingCents: 900 }],
      '/api/groups/4/settlements', 'POST',
      { from: 'Kayla', to: 'Sarah', cents: 500, expectedOutstandingCents: 900 },
    ],
    ['fetchSettlements', [4], '/api/groups/4/settlements', 'GET', undefined],
    ['sendReminder', [4, 'Kayla'], '/api/groups/4/reminders', 'POST', { to: 'Kayla' }],
    ['fetchNotifications', [], '/api/notifications', 'GET', undefined],
    ['markNotificationRead', [5], '/api/notifications/5/read', 'POST', undefined],
  ])('%s(%j) calls %s', async (name, args, url, method, body) => {
    fetchMock.mockResolvedValue(okResponse({ value: name }));

    await expect(api[name](...args)).resolves.toEqual({ value: name });

    const call = lastCall();
    expect(call.url).toBe(url);
    expect(call.method).toBe(method);
    expect(call.body).toEqual(body);
    expect(call.options.credentials).toBe('include');
    expect(call.options.headers['Content-Type']).toBe('application/json');
  });
});
