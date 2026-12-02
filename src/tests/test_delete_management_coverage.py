"""Additional authorization, rollback and edge-case contracts for deletion."""
import pytest
from test_edit_expense import setup, login, original, endpoint
from backend import repository as repo


def test_missing_and_unauthorized_expense_operations(setup):
    db, client = setup
    login(client)
    expense_id = repo.save_expense(db, original())["id"]
    assert client.get("/api/groups/999/deleted-expenses").status_code == 404
    assert client.delete(endpoint(expense_id, 999)).status_code == 404
    assert client.delete(endpoint(999)).status_code == 404
    login(client, "Ben")
    assert client.delete(endpoint(expense_id)).status_code == 403


def test_restore_rejects_removed_participant(setup):
    db, client = setup
    login(client)
    expense_id = repo.save_expense(db, original())["id"]
    url = endpoint(expense_id)
    assert client.delete(url).status_code == 200
    assert client.delete("/api/groups/1/members/Rui").status_code == 200
    assert client.post(url + "/restore").status_code == 400
    assert repo.list_expenses(db, 1) == []
    assert repo.list_expenses(db, 1, deleted=True)[0]["id"] == expense_id


def test_membership_and_archive_guards(setup):
    db, client = setup
    login(client)
    assert client.delete("/api/groups/999").status_code == 404
    assert client.post("/api/groups/999/leave").status_code == 404
    assert client.delete("/api/groups/1/members/Nobody").status_code == 404
    assert client.delete("/api/groups/1/members/Sarah").status_code == 400
    login(client, "Ben")
    assert client.post("/api/groups/1/leave").status_code == 403
    login(client, "Kayla")
    assert client.delete("/api/groups/1").status_code == 403
    login(client)
    assert client.delete("/api/groups/1/members/Kayla").status_code == 200
    assert client.delete("/api/groups/1/members/Rui").status_code == 200
    assert client.post("/api/groups/1/leave").status_code == 409
    assert repo.get_group(db, 1)["members"] == ["Sarah"]


def test_save_rechecks_membership_inside_transaction(setup, monkeypatch):
    db, _ = setup
    real = repo.get_group
    calls = 0
    def changed(connection, group_id):
        nonlocal calls
        calls += 1
        return real(connection, group_id) if calls == 1 else None
    monkeypatch.setattr(repo, "get_group", changed)
    with pytest.raises(ValueError, match="no longer active"):
        repo.save_expense(db, original())


def test_departed_balance_guard_rejects_nonzero_net(setup, monkeypatch):
    db, _ = setup
    monkeypatch.setattr(repo, "compute_nets", lambda *args: {"Sarah": -100, "Rui": 100})
    with pytest.raises(RuntimeError, match="former member"):
        repo.ensure_departed_balances_zero(db, 1, ["Sarah"])


def test_edit_rechecks_group_inside_transaction(setup, monkeypatch):
    db, _ = setup
    expense_id = repo.save_expense(db, original())["id"]
    real = repo.get_group
    calls = 0
    def changed(connection, group_id):
        nonlocal calls
        calls += 1
        return real(connection, group_id) if calls == 1 else None
    monkeypatch.setattr(repo, "get_group", changed)
    with pytest.raises(LookupError, match="Group not found"):
        repo.edit_expense(db, 1, expense_id, original())


def test_edit_rechecks_expense_inside_transaction(setup, monkeypatch):
    db, _ = setup
    expense_id = repo.save_expense(db, original())["id"]
    real = repo.get_group
    calls = 0
    def changed(connection, group_id):
        nonlocal calls
        calls += 1
        if calls == 2:
            connection.execute("UPDATE expenses SET deleted_at=CURRENT_TIMESTAMP WHERE id=?", (expense_id,))
        return real(connection, group_id)
    monkeypatch.setattr(repo, "get_group", changed)
    with pytest.raises(LookupError, match="Expense not found"):
        repo.edit_expense(db, 1, expense_id, original())
