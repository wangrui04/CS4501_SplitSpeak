from test_edit_expense import setup, login, original, endpoint
from backend.repository import save_expense, list_expenses, group_ledger


def test_delete_restore_preserves_expense(setup):
    db, client = setup
    login(client)
    expense_id = save_expense(db, original())["id"]
    url = endpoint(expense_id)
    before = list_expenses(db, 1)[0]
    assert client.delete(url).status_code == 200
    assert list_expenses(db, 1) == []
    assert group_ledger(db, 1) == []
    assert client.get(url).status_code == 404
    assert client.put(url, json=original()).status_code == 404
    deleted = client.get("/api/groups/1/deleted-expenses").json()[0]
    assert deleted["deleted_by"] == "Sarah"
    assert deleted["shares"] == before["shares"]
    assert client.delete(url).status_code == 409
    assert client.post(url + "/restore").status_code == 200
    after = list_expenses(db, 1)[0]
    for key in ("id", "shares", "payments", "lineItems", "charges"):
        assert after[key] == before[key]
    assert client.post(url + "/restore").status_code == 409


def test_only_creator_can_delete_or_restore(setup):
    db, client = setup
    expense_id = save_expense(db, original())["id"]
    url = endpoint(expense_id)
    login(client, "Kayla")
    assert client.delete(url).status_code == 403
    login(client)
    assert client.delete(url).status_code == 200
    login(client, "Kayla")
    assert client.get("/api/groups/1/deleted-expenses").status_code == 200
    assert client.post(url + "/restore").status_code == 403
    login(client, "Ben")
    assert client.get("/api/groups/1/deleted-expenses").status_code == 403
