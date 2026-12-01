"""Coverage for validation and calculation branches not hit elsewhere.

Covers allocation, manual entry, validator, pipeline error paths,
repository validators, the database wrapper, log redaction, and
grounding helpers. All data is synthetic.
"""

import logging
from decimal import Decimal

import pytest

import backend.manual as manual
import backend.pipeline as pipeline
from backend.allocation import (
    MissingChargeAmountError,
    MissingChargeMethodError,
    UnknownNameError,
    WeightsMismatchError,
    allocate_charges,
    allocate_items,
    format_cents,
    resolve_participants,
    split_cents,
)
from backend.database import create_database, seed_database
from backend.grounding import _format_price, _join_kinds, _within_one_edit
from backend.llm import FakeLlmClient
from backend.repository import (
    confirm_conversation_expense,
    create_conversation,
    edit_expense,
    get_conversation,
    get_group_balances,
    list_conversations,
    list_expenses,
    save_expense,
    update_conversation,
    validate_expense_data,
    validate_expense_details,
)
from backend.schemas import Participants
from backend.security import SecretRedactionFilter
from backend.validator import validate

ROSTER = ["Sarah", "Kayla", "Rui"]
APARTMENT = 1


@pytest.fixture
def db():
    connection = create_database(":memory:")
    seed_database(connection)
    yield connection
    connection.close()


def item(price="30.00", **extra):
    return {
        "name": "Dinner",
        "quantity": 1,
        "unitPrice": price,
        "participants": {"mode": "all", "names": []},
        **extra,
    }


def expense(**overrides):
    data = {
        "description": "Dinner",
        "payer": "ME",
        "items": [item()],
        "charges": [],
        "statedTotal": "30.00",
        "openQuestions": [],
    }
    data.update(overrides)
    return data


# ------------------------------------------------------------------
# allocation.py
# ------------------------------------------------------------------

def test_format_cents_rejects_non_integer():
    with pytest.raises(ValueError, match="integer"):
        format_cents(1.5)


def test_resolve_participants_accepts_pydantic_model():
    spec = Participants(mode="only", names=["ME", "Rui"])
    assert resolve_participants(spec, ROSTER, "Sarah") == ["Sarah", "Rui"]


def test_resolve_participants_rejects_unknown_mode():
    with pytest.raises(ValueError, match="Unknown participant mode"):
        resolve_participants({"mode": "some", "names": []}, ROSTER, "Sarah")


@pytest.mark.parametrize("amount, weights, sharers, message", [
    (-1, [1], ["Sarah"], "nonnegative integer cents"),
    (100, [1], [], "Invalid sharers"),
    (100, [1, 1], ["Sarah", "Sarah"], "Invalid sharers"),
    (100, [0, 0], ["Sarah", "Rui"], "positive sum"),
    (100, [-1, 2], ["Sarah", "Rui"], "positive sum"),
])
def test_split_cents_rejects_bad_input(amount, weights, sharers, message):
    with pytest.raises(ValueError, match=message):
        split_cents(amount, weights, sharers, "Sarah", ROSTER)


@pytest.mark.parametrize("bad_item, message", [
    (item(price=None), "Missing item price"),
    ({**item(), "quantity": 0}, "Invalid quantity"),
    (item(participants={"mode": "all_except", "names": ROSTER}), "No participants"),
])
def test_allocate_items_rejects_bad_items(bad_item, message):
    with pytest.raises(ValueError, match=message):
        allocate_items([bad_item], "Sarah", ROSTER, "Sarah")


def test_proportional_charge_with_zero_item_shares_splits_evenly():
    allocation = {
        "totalCents": 0,
        "shares": {name: 0 for name in ROSTER},
        "paid": {name: 0 for name in ROSTER},
        "lineItems": [],
    }
    charges = [{"kind": "fee", "amount": "3.00", "percent": None, "method": "proportional"}]

    result = allocate_charges(charges, allocation, "Sarah", ROSTER)

    assert result["shares"] == {"Sarah": 100, "Kayla": 100, "Rui": 100}
    assert result["totalCents"] == 300


# ------------------------------------------------------------------
# manual.py
# ------------------------------------------------------------------

def test_manual_amount_rejects_bool():
    with pytest.raises(manual.ManualEntryError, match="number"):
        manual._amount_text(True)


def test_manual_entry_surfaces_validator_error(monkeypatch):
    monkeypatch.setattr(manual, "validate", lambda *args: {
        "ok": False, "errors": [{"message": "boom"}],
    })
    payload = {
        "description": "Pizza", "amount": "12", "paidBy": "Sarah",
        "splitBetween": ["Sarah", "Rui"],
    }
    with pytest.raises(manual.ManualEntryError, match="boom"):
        manual.build_manual_expense(payload, ROSTER)


# ------------------------------------------------------------------
# validator.py
# ------------------------------------------------------------------

def codes(parsed, allocation, roster=ROSTER):
    result = validate(parsed, allocation, roster)
    return [error["code"] for error in result.get("errors", [])]


def good_allocation(**overrides):
    allocation = {
        "totalCents": 3000,
        "shares": {"Sarah": 1000, "Kayla": 1000, "Rui": 1000},
        "paid": {"Sarah": 3000},
    }
    allocation.update(overrides)
    return allocation


def test_validator_flags_non_integer_paid():
    parsed = expense(payer="Sarah")
    assert "NON_INTEGER_CENTS" in codes(parsed, good_allocation(paid={"Sarah": 30.0}))


def test_validator_flags_unknown_share_name():
    parsed = expense(payer="Sarah")
    allocation = good_allocation(shares={"Sarah": 1500, "Zed": 1500})
    assert "UNKNOWN_NAME" in codes(parsed, allocation)


def test_validator_flags_unparseable_item_price():
    parsed = expense(payer="Sarah", items=[item(price="abc")])
    assert "NEGATIVE_AMOUNT" in codes(parsed, good_allocation())


def test_validator_flags_stated_total_mismatch_with_charges():
    parsed = expense(
        payer="Sarah",
        statedTotal="50.00",
        charges=[{"kind": "tip", "amount": "3.00", "percent": None, "method": "equal"}],
    )
    assert "STATED_TOTAL_MISMATCH" in codes(parsed, good_allocation())


def test_validator_flags_unparseable_stated_total():
    parsed = expense(payer="Sarah", statedTotal="lots")
    assert "NEGATIVE_AMOUNT" in codes(parsed, good_allocation())


# ------------------------------------------------------------------
# pipeline.py
# ------------------------------------------------------------------

def run_turn(response, text="I paid $30 for dinner"):
    return pipeline.parse_turn(
        llm=FakeLlmClient([response]),
        conversation=[{"role": "user", "content": text}],
        roster=ROSTER,
        current_user="Sarah",
    )


def test_infer_trip_payer_gives_up_on_bad_price():
    data = {"items": [item(price="abc", paidBy="Rui")], "charges": []}
    assert pipeline._infer_trip_payer(data, ROSTER, "Sarah") is None


def test_pipeline_asks_about_unknown_payer(monkeypatch):
    monkeypatch.setattr(pipeline, "ground_payers", lambda data, *args: (data, None))
    result = run_turn(expense(payer="Zed"), "Zed paid $30")
    assert result == {"type": "question", "question": "Unknown member Zed. Who paid?"}


@pytest.mark.parametrize("error, expected", [
    (UnknownNameError("Zed"), "Unknown member Zed. Who did you mean?"),
    (WeightsMismatchError("Cabin"), "How should Cabin be weighted"),
    (MissingChargeMethodError(), "equally or proportionally"),
    (MissingChargeAmountError("How much was the tip?"), "How much was the tip?"),
    (ValueError("odd"), "Please clarify this expense: odd"),
])
def test_pipeline_turns_allocation_errors_into_questions(monkeypatch, error, expected):
    def explode(*args, **kwargs):
        raise error

    monkeypatch.setattr(pipeline, "allocate_items", explode)
    result = run_turn(expense())

    assert result["type"] == "question"
    assert expected in result["question"]


def test_pipeline_asks_when_validator_fails(monkeypatch):
    monkeypatch.setattr(pipeline, "validate", lambda *args: {
        "ok": False, "errors": [{"code": "MISSING_PAYER", "message": "Who paid?"}],
    })
    result = run_turn(expense())
    assert result == {"type": "question", "question": "Who paid for this expense?"}


def test_pipeline_asks_when_settlement_errors(monkeypatch):
    monkeypatch.setattr(pipeline, "compute_settlement", lambda *args: {"error": "bad"})
    result = run_turn(expense())
    assert result["type"] == "question"
    assert "amounts paid do not match" in result["question"]


# ------------------------------------------------------------------
# repository.py: save, balances, conversations
# ------------------------------------------------------------------

def stored(**overrides):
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
    return data


@pytest.mark.parametrize("overrides, message", [
    ({"groupId": 999}, "Unknown group"),
    ({"source": "scraped"}, "Invalid source"),
    ({"createdBy": "Zed"}, "Unknown member"),
])
def test_save_expense_rejects(db, overrides, message):
    with pytest.raises(ValueError, match=message):
        save_expense(db, stored(**overrides))


def test_balances_for_missing_group_is_none(db):
    assert get_group_balances(db, 999) is None


def test_expense_without_details_row_gets_defaults(db):
    db.execute(
        "INSERT INTO expenses (group_id, description, payer_name, total_cents, "
        "source, created_by) VALUES (1, 'Legacy', 'Sarah', 500, 'manual', 'Sarah')"
    )
    db.execute("DROP TABLE IF EXISTS expense_details")

    [legacy] = list_expenses(db, APARTMENT)

    assert legacy["lineItems"] == [] and legacy["charges"] == []
    assert legacy["version"] == 1
    assert legacy["payments"] == [{"name": "Sarah", "cents": 500}]


def test_conversation_messages_and_listing(db):
    record = create_conversation(db, {
        "groupId": APARTMENT, "userName": "Sarah", "promptCount": 1,
        "status": "pending",
        "messages": [{"role": "user", "content": "hi"}],
    })
    conv_id = record["id"]

    update_conversation(db, conv_id, {
        "status": "preview",
        "finalPreview": {"validated": True},
        "messages": [
            {"role": "user", "content": "new"},
            {"role": "assistant", "content": "ok"},
        ],
    })
    update_conversation(db, conv_id, {"messages": []})

    [listed] = list_conversations(db, APARTMENT)
    assert listed["finalPreview"] == {"validated": True}
    assert listed["messages"] == []

    with pytest.raises(ValueError, match="Unknown field"):
        update_conversation(db, conv_id, {"bogus": 1})


# ------------------------------------------------------------------
# repository.py: confirm_conversation_expense
# ------------------------------------------------------------------

def preview(**overrides):
    data = {
        "validated": True,
        "description": "Dinner",
        "payer": "Sarah",
        "totalCents": 2000,
        "shares": [
            {"name": "Sarah", "cents": 1000},
            {"name": "Kayla", "cents": 1000},
        ],
    }
    data.update(overrides)
    return data


def draft(db, final_preview, status="preview", group_id=APARTMENT):
    conv_id = create_conversation(db, {
        "groupId": group_id, "userName": "Sarah", "promptCount": 1,
        "status": status,
    })["id"]
    update_conversation(db, conv_id, {"finalPreview": final_preview})
    return conv_id


def test_confirm_missing_conversation(db):
    with pytest.raises(ValueError, match="Conversation not found"):
        confirm_conversation_expense(db, 999, "Sarah")


@pytest.mark.parametrize("final_preview, confirmed_by, message", [
    (None, "Sarah", "Missing or invalid preview"),
    (preview(validated=False), "Sarah", "not validated"),
    (preview(), "Zed", "Confirmed by user not in group"),
    (preview(payer="Zed"), "Sarah", "Unknown or missing payer"),
    (preview(shares=[]), "Sarah", "Shares list is empty"),
    (preview(totalCents=0), "Sarah", "positive integer cents"),
    (preview(shares=[{"name": "Zed", "cents": 2000}]), "Sarah", "Unknown member in shares"),
    (
        preview(shares=[{"name": "Sarah", "cents": 1000}, {"name": "Sarah", "cents": 1000}]),
        "Sarah", "Duplicate member",
    ),
    (preview(shares=[{"name": "Sarah", "cents": -1}]), "Sarah", "nonnegative"),
    (preview(paid=[{"name": "Zed", "cents": 2000}]), "Sarah", "Invalid amounts paid"),
    (preview(paid=[{"name": "Sarah", "cents": 1500}]), "Sarah", "do not match total"),
])
def test_confirm_rejects_bad_previews(db, final_preview, confirmed_by, message):
    conv_id = draft(db, final_preview)
    with pytest.raises(ValueError, match=message):
        confirm_conversation_expense(db, conv_id, confirmed_by)
    assert list_expenses(db, APARTMENT) == []


def test_confirm_rejects_draft_whose_group_is_gone(db):
    db.execute("PRAGMA foreign_keys=OFF")
    conv_id = draft(db, preview(), group_id=999)
    with pytest.raises(ValueError, match="Group not found"):
        confirm_conversation_expense(db, conv_id, "Sarah")


def test_confirm_without_paid_defaults_to_payer(db):
    conv_id = draft(db, preview())
    result = confirm_conversation_expense(db, conv_id, "Kayla")

    [saved] = list_expenses(db, APARTMENT)
    assert result["status"] == "confirmed"
    assert saved["payments"] == [{"name": "Sarah", "cents": 2000}]
    assert get_conversation(db, conv_id)["status"] == "confirmed"


# ------------------------------------------------------------------
# repository.py: validate_expense_details / validate_expense_data
# ------------------------------------------------------------------

MEMBERS = {"Sarah", "Kayla"}


def line(**overrides):
    data = {"name": "Pizza", "quantity": 1, "unitPriceCents": 1000}
    data.update(overrides)
    return data


@pytest.mark.parametrize("data, message", [
    ({"lineItems": "x"}, "Invalid line items"),
    ({"charges": "x"}, "Invalid charges"),
    ({"lineItems": [5]}, "Invalid item"),
    ({"lineItems": [line(name=" ")]}, "Item name is required"),
    ({"lineItems": [line(quantity=0)]}, "Invalid item quantity"),
    ({"lineItems": [line(refundCents=-1)]}, "Invalid refund"),
    ({"lineItems": [line(unitPriceCents=-1)]}, "Invalid unit price"),
    ({"lineItems": [line(totalCents=999)]}, "does not match price"),
    ({"lineItems": [{"name": "Pizza", "totalCents": "x"}]}, "Invalid item total"),
    ({"lineItems": [{"name": "Pizza", "totalCents": -5}]}, "cannot be negative"),
    ({"lineItems": [line(participants=[])]}, "Invalid item participants"),
    ({"lineItems": [line(participants=["Zed"])]}, "Invalid item participants"),
    ({"lineItems": [line(paidBy="Zed")]}, "Unknown item payer"),
    ({"lineItems": [line(shares={"Zed": 1000})]}, "Unknown item participant"),
    ({"lineItems": [line(shares={"Sarah": -1})]}, "Invalid item shares"),
    ({"lineItems": [line(shares={"Sarah": 1})]}, "do not match cost"),
    ({"charges": [5]}, "Invalid charge"),
    ({"charges": [{"amountCents": -1}]}, "Invalid charge amount"),
    ({"lineItems": [line(unitPriceCents=10)]}, "do not match expense total"),
])
def test_validate_expense_details_rejects(data, message):
    with pytest.raises(ValueError, match=message):
        validate_expense_details({"totalCents": 1000, **data}, MEMBERS)


def test_validate_expense_details_accepts_itemized_with_charge():
    validate_expense_details({
        "totalCents": 1100,
        "lineItems": [line(participants=["Sarah"], paidBy="Kayla", shares={"Sarah": 1000})],
        "charges": [{"amountCents": 100}],
    }, MEMBERS)


GROUP = {"id": 1, "members": ["Sarah", "Kayla"]}


def edit_data(**overrides):
    data = {
        "groupId": 1,
        "description": "Dinner",
        "payer": "Sarah",
        "totalCents": 2000,
        "shares": [{"name": "Sarah", "cents": 1000}, {"name": "Kayla", "cents": 1000}],
    }
    data.update(overrides)
    return data


@pytest.mark.parametrize("overrides, message", [
    ({"totalCents": 0}, "Invalid cents"),
    ({"description": " "}, "Description is required"),
    ({"payer": "Zed"}, "Unknown payer"),
    ({"createdBy": "Zed"}, "Unknown member"),
    ({"groupId": 2}, "Group mismatch"),
    ({"shares": []}, "Missing shares"),
    ({"shares": [5]}, "Invalid shares"),
    ({"shares": [{"name": "Zed", "cents": 2000}]}, "Unknown member"),
    ({"shares": [{"name": "Sarah", "cents": "x"}]}, "Invalid share amount"),
    (
        {"shares": [{"name": "Sarah", "cents": 1000}, {"name": "Sarah", "cents": 1000}]},
        "Duplicate shares",
    ),
    ({"shares": [{"name": "Sarah", "cents": 1}]}, "do not sum to total"),
    ({"payments": []}, "Missing payments"),
    ({"payments": [5]}, "Invalid payments"),
    ({"payments": [{"name": "Zed", "cents": 2000}]}, "Unknown payment member"),
    ({"payments": [{"name": "Sarah", "cents": 20.0}]}, "Invalid payment amount"),
    (
        {"payments": [{"name": "Sarah", "cents": 1000}, {"name": "Sarah", "cents": 1000}]},
        "Duplicate payments",
    ),
    ({"payments": [{"name": "Sarah", "cents": 1}]}, "Payments do not sum"),
])
def test_validate_expense_data_rejects(overrides, message):
    with pytest.raises(ValueError, match=message):
        validate_expense_data(edit_data(**overrides), GROUP)


def test_edit_expense_missing_group(db):
    with pytest.raises(ValueError, match="Group not found"):
        edit_expense(db, 999, 1, edit_data())


# ------------------------------------------------------------------
# database.py
# ------------------------------------------------------------------

def test_locked_connection_passthroughs():
    connection = create_database(":memory:")
    connection.executescript("CREATE TABLE t (x INTEGER);")
    connection.execute("INSERT INTO t VALUES (1)")
    connection.rollback()
    connection.execute("INSERT INTO t VALUES (2)")
    connection.commit()

    assert [row["x"] for row in connection.execute("SELECT x FROM t")] == [2]
    # Unknown attributes fall through to the sqlite3 connection.
    assert connection.total_changes >= 1
    connection.close()


def test_failed_transaction_start_releases_lock():
    connection = create_database(":memory:")
    connection.close()

    with pytest.raises(Exception):
        with connection:
            pass

    # The lock was released, so it can be taken again immediately.
    assert connection._lock.acquire(blocking=False)
    connection._lock.release()


# ------------------------------------------------------------------
# security.py: SecretRedactionFilter
# ------------------------------------------------------------------

SECRET = "sk-ant-supersecret-123"


def record(msg, args):
    return logging.LogRecord("t", logging.INFO, __file__, 1, msg, args, None)


@pytest.fixture
def secret_env(monkeypatch):
    for name in ("GEMINI_API_KEY", "GROQ_API_KEY", "SESSION_SECRET"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("ANTHROPIC_API_KEY", SECRET)


def test_filter_passes_records_when_no_secrets_set(monkeypatch):
    for name in ("ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "SESSION_SECRET"):
        monkeypatch.delenv(name, raising=False)
    entry = record("hello %s", ("x",))
    assert SecretRedactionFilter().filter(entry) is True
    assert entry.args == ("x",)


def test_filter_tolerates_unformattable_record(secret_env):
    entry = record("%d", ("not a number",))
    assert SecretRedactionFilter().filter(entry) is True


def test_filter_keeps_non_string_args(secret_env):
    entry = record(f"key {SECRET} count %d", (3,))
    SecretRedactionFilter().filter(entry)
    assert entry.getMessage() == "key [REDACTED] count 3"


def test_filter_redacts_dict_args(secret_env):
    entry = record("key %(key)s", ({"key": SECRET},))
    SecretRedactionFilter().filter(entry)
    assert entry.getMessage() == "key [REDACTED]"


def test_filter_redacts_secret_inside_container_arg(secret_env):
    entry = record("keys %s", ([SECRET],))
    SecretRedactionFilter().filter(entry)
    assert SECRET not in entry.getMessage()
    assert entry.args == ()


# ------------------------------------------------------------------
# grounding.py helpers
# ------------------------------------------------------------------

def test_within_one_edit_single_substitution():
    assert _within_one_edit("rux", "rui") is True


def test_format_price_keeps_cents():
    assert _format_price(Decimal("12.5")) == "12.50"
    assert _format_price(Decimal("12")) == "12"


def test_join_kinds_three():
    assert _join_kinds(["tax", "tip", "fee"]) == "the tax, tip, and fee"
