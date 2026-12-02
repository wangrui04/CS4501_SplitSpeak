from test_edit_expense import setup, login, original
from backend.repository import save_expense, get_group

def test_remove_and_readd(setup):
    db, client = setup
    login(client, "Kayla")
    assert client.delete("/api/groups/1/members/Rui").status_code == 403
    login(client)
    assert client.delete("/api/groups/1/members/Rui").status_code == 200
    assert "Rui" not in get_group(db, 1)["members"]
    login(client, "Rui")
    assert client.get("/api/groups/1").status_code == 403
    login(client)
    assert client.post("/api/groups/1/members", json={"name":"Rui"}).status_code == 201
    assert "Rui" in get_group(db, 1)["members"]

def test_unsettled_actions_blocked(setup):
    db, client = setup
    save_expense(db, original())
    login(client)
    assert client.delete("/api/groups/1/members/Rui").status_code == 409
    assert client.delete("/api/groups/1").status_code == 409
    login(client, "Rui")
    assert client.post("/api/groups/1/leave").status_code == 409

def test_owner_transfer_and_archive(setup):
    db, client = setup
    login(client)
    assert client.post("/api/groups/1/leave").status_code == 200
    assert get_group(db, 1)["owner"] == "Kayla"
    login(client, "Kayla")
    assert client.delete("/api/groups/1").status_code == 200
    assert get_group(db, 1) is None
    assert db.execute("SELECT archived_at FROM groups WHERE id=1").fetchone()["archived_at"]
