"""Coverage for API error paths, app startup, and the unmounted
expense_split router. The LLM is always a fake.
"""

import runpy
import sqlite3
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
from starlette.middleware.sessions import SessionMiddleware

import backend.expense_split as expense_split
import backend.llm as llm_module
import backend.main as main
from backend.database import create_database, seed_database
from backend.group_management import add_member, create_group, normalize_member
from backend.llm import DemoLlmClient, FakeLlmClient, FixtureLlmClient
from backend.repository import create_conversation, list_expenses, save_expense
from backend.schemas import ChatRequest

SECRET = "test-secret-with-at-least-32-characters"
APARTMENT = 1
TRIP = 2


def expense_json(price="30.00"):
    return {
        "description": "Dinner",
        "payer": "ME",
        "items": [{
            "name": "Dinner",
            "quantity": 1,
            "unitPrice": price,
            "participants": {"mode": "all", "names": []},
        }],
        "charges": [],
        "statedTotal": price,
        "openQuestions": [],
    }


def question_json(text):
    return {
        "description": "Dinner", "payer": None, "items": [], "charges": [],
        "statedTotal": None,
        "openQuestions": [{"field": "payer", "question": text}],
    }


@pytest.fixture
def db():
    connection = create_database(":memory:")
    seed_database(connection)
    yield connection
    connection.close()


def make_client(db, llm=None):
    return TestClient(create_app_for(db, llm))


def create_app_for(db, llm=None):
    return main.create_app(db=db, session_secret=SECRET, llm=llm)


def login(client, name="Sarah"):
    assert client.post("/api/session", json={"name": name}).status_code == 200


def saved_expense(db, **overrides):
    data = {
        "groupId": APARTMENT,
        "description": "Dinner",
        "payer": "Sarah",
        "totalCents": 3000,
        "source": "manual",
        "createdBy": "Sarah",
        "shares": [
            {"name": "Sarah", "cents": 1000},
            {"name": "Kayla", "cents": 1000},
            {"name": "Rui", "cents": 1000},
        ],
    }
    data.update(overrides)
    return save_expense(db, data)["id"]


def endpoint(app, path, method):
    return next(
        route.endpoint for route in app.routes
        if getattr(route, "path", None) == path and method in route.methods
    )


# ------------------------------------------------------------------
# main.py: session and routing guards
# ------------------------------------------------------------------

def test_session_for_removed_member_is_rejected(db):
    client = make_client(db)
    login(client)
    db.execute("DELETE FROM group_members WHERE name='Sarah'")

    response = client.get("/api/groups")

    assert response.status_code == 401
    assert response.json()["detail"] == "Sign in required"


def test_missing_group_is_404(db):
    client = make_client(db)
    login(client)
    assert client.get("/api/groups/999").status_code == 404


def test_chat_and_confirm_require_user_when_called_directly(db):
    app = create_app_for(db)
    request = SimpleNamespace(session={})

    chat = endpoint(app, "/api/chat", "POST")
    with pytest.raises(HTTPException) as info:
        chat(ChatRequest(message="hi", groupId=APARTMENT), request)
    assert info.value.status_code == 401

    confirm = endpoint(app, "/api/conversations/{conversation_id}/confirm", "POST")
    with pytest.raises(HTTPException) as info:
        confirm(1, request)
    assert info.value.status_code == 401


# ------------------------------------------------------------------
# main.py: chat
# ------------------------------------------------------------------

def test_chat_uses_claude_client_from_env(db, monkeypatch):
    built = {}

    class StubClaude:
        def __init__(self, api_key, model):
            built.update(api_key=api_key, model=model)

        def parse(self, **kwargs):
            return expense_json()

    monkeypatch.setattr(llm_module, "ClaudeLlmClient", StubClaude)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    monkeypatch.setenv("LLM_MODEL", "claude-test")

    client = make_client(db)
    login(client)
    response = client.post("/api/chat", json={
        "groupId": APARTMENT, "message": "I paid $30 for dinner",
    })

    assert response.json()["type"] == "preview"
    assert built == {"api_key": "sk-test", "model": "claude-test"}


def test_chat_without_any_llm_is_500(db, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    client = make_client(db)
    login(client)

    response = client.post("/api/chat", json={"groupId": APARTMENT, "message": "hi"})

    assert response.status_code == 500


def test_chat_on_closed_conversation_is_409(db):
    client = make_client(db)
    login(client)
    conv = create_conversation(db, {
        "groupId": APARTMENT, "userName": "Sarah", "promptCount": 1,
        "status": "confirmed",
    })

    response = client.post("/api/chat", json={
        "conversationId": conv["id"], "message": "more",
    })

    assert response.status_code == 409


def test_chat_conversation_group_mismatch_is_400(db):
    llm = FakeLlmClient([question_json("Who paid?")])
    client = make_client(db, llm)
    login(client)
    first = client.post("/api/chat", json={"groupId": APARTMENT, "message": "dinner"}).json()

    response = client.post("/api/chat", json={
        "groupId": TRIP, "conversationId": first["conversationId"], "message": "me",
    })

    assert response.status_code == 400


def test_chat_reports_unexpected_pipeline_result(db, monkeypatch):
    monkeypatch.setattr(main, "parse_turn", lambda **kwargs: {"type": "weird"})
    client = make_client(db, FakeLlmClient([]))
    login(client)

    body = client.post("/api/chat", json={"groupId": APARTMENT, "message": "hi"}).json()

    assert body["type"] == "error"
    assert body["message"] == "Unexpected error processing expense."


def test_group_chat_path_body_mismatch(db):
    client = make_client(db, FakeLlmClient([]))
    login(client)

    response = client.post(f"/api/groups/{APARTMENT}/chat", json={
        "groupId": TRIP, "message": "hi",
    })

    assert response.status_code == 400


# ------------------------------------------------------------------
# main.py: conversations, confirm, balances
# ------------------------------------------------------------------

def test_create_conversation_endpoint(db):
    client = make_client(db)
    login(client)

    assert client.post("/api/conversations", json={}).status_code == 400
    assert client.post("/api/conversations", json={"groupId": 999}).status_code == 404

    created = client.post("/api/conversations", json={"group_id": APARTMENT})
    assert created.status_code == 200
    assert created.json()["promptCount"] == 0

    login(client, "Aly")
    assert client.post("/api/conversations", json={"groupId": APARTMENT}).status_code == 403


def test_get_missing_conversation_is_404(db):
    client = make_client(db)
    login(client)
    assert client.get("/api/conversations/999").status_code == 404


def test_group_conversations_endpoint(db):
    client = make_client(db)
    login(client)
    create_conversation(db, {
        "groupId": APARTMENT, "userName": "Sarah", "promptCount": 0, "status": "pending",
    })

    assert client.get("/api/groups/999/conversations").status_code == 404
    listed = client.get(f"/api/groups/{APARTMENT}/conversations")
    assert listed.status_code == 200 and len(listed.json()) == 1

    login(client, "Aly")
    assert client.get(f"/api/groups/{APARTMENT}/conversations").status_code == 403


def test_confirm_body_requires_conversation_id(db):
    client = make_client(db)
    login(client)
    assert client.post("/api/expenses/confirm", json={}).status_code == 400


def test_balances_guards(db):
    client = make_client(db)
    login(client, "Aly")
    assert client.get("/api/groups/999/balances").status_code == 404
    assert client.get(f"/api/groups/{APARTMENT}/balances").status_code == 403


# ------------------------------------------------------------------
# main.py: select_llm, get_app, __main__
# ------------------------------------------------------------------

def test_select_llm_providers():
    assert isinstance(main.select_llm({"LLM_PROVIDER": "fake"}), FixtureLlmClient)
    assert main.select_llm({"LLM_PROVIDER": "claude"}) is None
    assert isinstance(main.select_llm({"LLM_PROVIDER": "demo"}), DemoLlmClient)
    assert main.select_llm({"ANTHROPIC_API_KEY": "sk-test"}) is None


def test_get_app_reads_environment(monkeypatch):
    monkeypatch.setenv("DB_PATH", ":memory:")
    monkeypatch.setenv("LLM_PROVIDER", "fake")
    monkeypatch.setenv("WEB_ORIGINS", "http://a.test, ,http://b.test")

    app = main.get_app()

    assert isinstance(app.state.llm, FixtureLlmClient)
    with TestClient(app) as client:
        assert client.get("/health").json() == {"status": "ok"}
        assert "Sarah" in client.get("/api/session/names").json()


@pytest.mark.filterwarnings("ignore::RuntimeWarning")
def test_running_main_module_starts_uvicorn(monkeypatch):
    calls = {}
    monkeypatch.setenv("LLM_PROVIDER", "fake")
    monkeypatch.delenv("WEB_ORIGINS", raising=False)
    monkeypatch.setattr("uvicorn.run", lambda app, **kwargs: calls.update(kwargs))

    runpy.run_module("backend.main", run_name="__main__")

    assert calls == {"host": "127.0.0.1", "port": 8000}


# ------------------------------------------------------------------
# group_management.py
# ------------------------------------------------------------------

class FailingInsertDb:
    """Wraps a connection so one INSERT raises IntegrityError."""

    def __init__(self, db, marker):
        self.db = db
        self.marker = marker

    def execute(self, sql, parameters=()):
        if self.marker in sql:
            raise sqlite3.IntegrityError("forced")
        return self.db.execute(sql, parameters)

    def __enter__(self):
        self.db.__enter__()
        return self

    def __exit__(self, *exc_info):
        return self.db.__exit__(*exc_info)


def test_normalize_member_rejects_bad_names(db):
    with pytest.raises(ValueError, match="string"):
        normalize_member(db, 42)
    with pytest.raises(ValueError, match="1-80"):
        normalize_member(db, "   ")


def test_create_group_limits(db):
    with pytest.raises(ValueError, match="Too many members"):
        create_group(db, "Huge", [f"P{n}" for n in range(51)])
    with pytest.raises(ValueError, match="at least one member"):
        create_group(db, "Empty", [])


def test_create_group_integrity_error(db):
    with pytest.raises(ValueError, match="Unable to create group"):
        create_group(FailingInsertDb(db, "INSERT INTO groups"), "New", ["Sarah"])


def test_add_member_errors(db):
    with pytest.raises(ValueError, match="Group not found"):
        add_member(db, 999, "Zed")

    full = create_group(db, "Full", [f"P{n}" for n in range(50)])
    with pytest.raises(ValueError, match="limit reached"):
        add_member(db, full["id"], "Zed")

    with pytest.raises(ValueError, match="Unable to add member"):
        add_member(FailingInsertDb(db, "INSERT INTO group_members"), APARTMENT, "Zed")


def test_create_group_endpoint_skips_current_user_in_members(db):
    client = make_client(db)
    login(client)

    response = client.post("/api/groups", json={"name": "Movie night", "members": [" sarah ", "Rui"]})

    assert response.status_code == 201
    assert response.json()["members"] == ["Sarah", "Rui"]


def test_edit_expense_endpoint_guards(db):
    expense_id = saved_expense(db)
    client = make_client(db)
    login(client)
    body = {
        "description": "Dinner", "payer": "Sarah", "totalCents": 3000,
        "shares": [{"name": "Sarah", "cents": 3000}], "version": 99,
    }

    assert client.put(f"/api/groups/999/expenses/{expense_id}", json=body).status_code == 404
    response = client.put(f"/api/groups/{APARTMENT}/expenses/{expense_id}", json=body)
    assert response.status_code == 409
    assert "modified" in response.json()["detail"]


def test_get_expense_details_endpoint(db):
    expense_id = saved_expense(db)
    client = make_client(db)
    login(client)

    assert client.get(f"/api/groups/999/expenses/{expense_id}").status_code == 404
    assert client.get(f"/api/groups/{APARTMENT}/expenses/999").status_code == 404
    detail = client.get(f"/api/groups/{APARTMENT}/expenses/{expense_id}")
    assert detail.status_code == 200
    assert detail.json()["totalCents"] == 3000

    login(client, "Aly")
    assert client.get(f"/api/groups/{APARTMENT}/expenses/{expense_id}").status_code == 403


# ------------------------------------------------------------------
# settle_up.py
# ------------------------------------------------------------------

def test_settlements_for_missing_group_is_404(db):
    client = make_client(db)
    login(client)
    assert client.get("/api/groups/999/settlements").status_code == 404


# ------------------------------------------------------------------
# expense_split.py (router is not mounted by create_app)
# ------------------------------------------------------------------

@pytest.mark.parametrize("item, message", [
    ("x", "Invalid line item"),
    ({"name": " "}, "Item name is required"),
    ({"name": "Pizza", "quantity": 0, "unitPriceCents": 100}, "Invalid item quantity"),
    ({"name": "Pizza", "quantity": 1, "unitPriceCents": -1}, "Invalid item price"),
    ({"name": "Pizza", "totalCents": -1}, "cannot be negative"),
])
def test_item_total_rejects(item, message):
    with pytest.raises(ValueError, match=message):
        expense_split.get_item_total(item)


def test_item_total_from_total_or_quantity():
    assert expense_split.get_item_total({"name": "A", "totalCents": 500}) == 500
    assert expense_split.get_item_total({"name": "A", "quantity": 3, "unitPriceCents": 200}) == 600


MEMBERS = ["Sarah", "Kayla", "Rui"]


def details(**overrides):
    data = {
        "description": "Dinner",
        "payer": "Sarah",
        "totalCents": 3000,
        "shares": [
            {"name": "Sarah", "cents": 1500},
            {"name": "Kayla", "cents": 1500},
        ],
        "payments": [{"name": "Sarah", "cents": 3000}],
    }
    data.update(overrides)
    return data


@pytest.mark.parametrize("data, message", [
    ("x", "Invalid expense"),
    (details(totalCents=0), "positive integer cents"),
    (details(description=""), "Description is required"),
    (details(payer="Zed"), "Unknown member"),
    (details(shares=[]), "At least one share"),
    (details(payments=[]), "At least one payment"),
    (details(shares=[5]), "Invalid shares"),
    (details(shares=[{"name": "Zed", "cents": 3000}]), "Unknown member"),
    (details(shares=[{"name": "Sarah", "cents": "x"}]), "Invalid shares"),
    (details(shares=[{"name": "Sarah", "cents": -1}]), "cannot be negative"),
    (
        details(shares=[{"name": "Sarah", "cents": 1500}, {"name": "Sarah", "cents": 1500}]),
        "Duplicate member in shares",
    ),
    (details(shares=[{"name": "Sarah", "cents": 1}]), "Shares do not sum"),
    (details(lineItems="x"), "Invalid line items"),
    (details(lineItems=[], charges="x"), "Invalid charges"),
    (details(lineItems=[{"name": "A", "totalCents": 3000}], charges=[5]), "Invalid charge"),
    (
        details(lineItems=[{"name": "A", "totalCents": 3000}], charges=[{"amountCents": -1}]),
        "Invalid charge amount",
    ),
    (details(lineItems=[{"name": "A", "totalCents": 100}]), "do not sum to total"),
    (
        details(lineItems=[{"name": "A", "totalCents": 3000, "participants": "Sarah"}]),
        "Invalid participants",
    ),
    (
        details(lineItems=[{"name": "A", "totalCents": 3000, "shares": {"Zed": 3000}}]),
        "Unknown item participant",
    ),
])
def test_validate_details_rejects(data, message):
    with pytest.raises(ValueError, match=message):
        expense_split.validate_details(data, MEMBERS)


def test_validate_details_accepts_itemized():
    data = details(
        lineItems=[
            {"name": "A", "totalCents": 2500, "participants": ["Sarah", "Kayla"]},
            {"name": "B", "totalCents": 200},
        ],
        charges=[{"amountCents": 300}],
    )
    assert expense_split.validate_details(data, MEMBERS) is True


def split_app(db):
    app = FastAPI()
    app.state.db = db
    app.add_middleware(SessionMiddleware, secret_key=SECRET)

    @app.post("/login/{name}")
    def fake_login(name: str, request: Request):
        request.session["name"] = name
        return {"ok": True}

    app.include_router(expense_split.router)
    client = TestClient(app)
    return client


def test_split_router_edit_and_detail(db):
    expense_id = saved_expense(db)
    client = split_app(db)
    base = f"/api/groups/{APARTMENT}/expenses"

    assert client.put(f"/api/groups/999/expenses/{expense_id}", json=details()).status_code == 404
    client.post("/login/Aly")
    assert client.put(f"{base}/{expense_id}", json=details()).status_code == 403
    assert client.get(f"{base}/{expense_id}").status_code == 403

    client.post("/login/Sarah")
    assert client.put(f"{base}/999", json=details()).status_code == 404
    assert client.put(f"{base}/{expense_id}", json=details(payer="Zed")).status_code == 400
    assert client.put(f"{base}/{expense_id}", json=details(version=42)).status_code == 409

    updated = client.put(f"{base}/{expense_id}", json=details(
        description=" Late dinner ",
        lineItems=[{"name": "Pasta", "totalCents": 3000}],
        charges=[],
    ))
    assert updated.status_code == 200
    assert updated.json()["description"] == "Late dinner"
    assert updated.json()["shares"] == details()["shares"]

    detail = client.get(f"{base}/{expense_id}")
    assert detail.status_code == 200
    assert detail.json()["settlement"]["transfers"] == [
        {"from": "Kayla", "to": "Sarah", "cents": 1500},
    ]
    assert client.get("/api/groups/999/expenses/1").status_code == 404
    assert client.get(f"{base}/999").status_code == 404


def test_update_saved_expense_without_itemization(db):
    expense_id = saved_expense(db)
    result = expense_split.update_saved_expense(db, APARTMENT, expense_id, details())
    assert result["totalCents"] == 3000
    assert [p["name"] for p in list_expenses(db, APARTMENT)[0]["payments"]] == ["Sarah"]


def test_update_saved_expense_when_group_is_gone(db):
    expense_id = saved_expense(db)
    db.execute("PRAGMA foreign_keys=OFF")
    db.execute("DELETE FROM group_members WHERE group_id=?", (APARTMENT,))
    db.execute("DELETE FROM groups WHERE id=?", (APARTMENT,))

    with pytest.raises(LookupError, match="Group not found"):
        expense_split.update_saved_expense(db, APARTMENT, expense_id, details())


class StaleUpdateDb:
    """Reports zero rows updated, as if another edit won the race."""

    def __init__(self, db):
        self.db = db

    def execute(self, sql, parameters=()):
        result = self.db.execute(sql, parameters)
        if "UPDATE expenses" in sql:
            return SimpleNamespace(rowcount=0)
        return result

    def __enter__(self):
        self.db.__enter__()
        return self

    def __exit__(self, *exc_info):
        return self.db.__exit__(*exc_info)


def test_update_saved_expense_detects_concurrent_edit(db):
    expense_id = saved_expense(db)
    with pytest.raises(RuntimeError, match="changed during editing"):
        expense_split.update_saved_expense(StaleUpdateDb(db), APARTMENT, expense_id, details())
    # The transaction rolled back, so the original description remains.
    assert list_expenses(db, APARTMENT)[0]["description"] == "Dinner"
