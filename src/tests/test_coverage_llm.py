"""Coverage for LLM client branches the provider tests don't reach.

Every SDK and HTTP client is mocked; no paid API is called.
"""

import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import httpx
import pytest

from backend.llm import (
    ClaudeLlmClient,
    DemoLlmClient,
    FixtureLlmClient,
    GeminiLlmClient,
    GroqLlmClient,
    LlmError,
)
from backend.schemas import ParsedExpense

ROSTER = ["Sarah", "Kayla", "Rui"]
MESSAGES = [{"role": "user", "content": "Dinner was $30"}]


def valid_expense():
    return {
        "description": "Dinner",
        "payer": "ME",
        "items": [{
            "name": "Dinner",
            "quantity": 1,
            "unitPrice": "30.00",
            "participants": {"mode": "all", "names": []},
        }],
        "charges": [],
        "statedTotal": "30.00",
        "openQuestions": [],
    }


def parse(client, messages=MESSAGES):
    return client.parse(messages=messages, roster=ROSTER, current_user="Sarah")


# ------------------------------------------------------------------
# FixtureLlmClient
# ------------------------------------------------------------------

def test_fixture_client_rejects_unknown_message(tmp_path):
    path = tmp_path / "fixtures.json"
    path.write_text(json.dumps({"responses": {"known": valid_expense()}}))
    client = FixtureLlmClient(path=path)

    with pytest.raises(LlmError, match="No fixture"):
        parse(client, [{"role": "user", "content": "unknown"}])

    assert client.calls == [{"message": "unknown", "current_user": "Sarah"}]


# ------------------------------------------------------------------
# DemoLlmClient: every scripted branch returns schema-valid output
# ------------------------------------------------------------------

def demo(*texts):
    messages = [{"role": "user", "content": text} for text in texts]
    result = DemoLlmClient().parse(
        messages=messages, roster=ROSTER, current_user="Sarah"
    )
    ParsedExpense.model_validate(result)
    return result


def test_demo_empty_conversation_uses_default_amount():
    result = DemoLlmClient().parse(messages=[], roster=ROSTER, current_user="Sarah")
    assert result["statedTotal"] == "30.00"


def test_demo_typo_story_asks_then_resolves():
    asked = demo("dinr, split the rest")
    assert asked["openQuestions"]
    resolved = demo("dinr, split the rest", "no, that's it")
    assert resolved["statedTotal"] == "26.00"
    assert resolved["openQuestions"] == []


def test_demo_missing_prices_then_answered():
    asked = demo("Kayla and I shared nachos, Rui had two drinks")
    assert asked["items"][0]["unitPrice"] is None
    answered = demo("Kayla and I shared nachos, Rui had two drinks", "nachos 16")
    assert answered["statedTotal"] == "26.00"


def test_demo_proportional_tip():
    result = demo("Kayla had 2 drinks, Rui 1, tip split proportional")
    assert result["charges"][0]["method"] == "proportional"


def test_demo_multi_item():
    result = demo("nachos and a burger and pasta")
    assert [item["name"] for item in result["items"]] == ["Nachos", "Burger", "Pasta"]


def test_demo_except_named_member():
    result = demo("Groceries $40 everyone except rui")
    item = result["items"][0]
    assert item["participants"] == {"mode": "all_except", "names": ["Rui"]}
    assert item["unitPrice"] == "40.00"


def test_demo_except_without_known_name_excludes_me():
    result = demo("everyone except nobody paid 12.50")
    assert result["items"][0]["participants"]["names"] == ["ME"]
    assert result["statedTotal"] == "12.50"


def test_demo_only_named_members():
    result = demo("only kayla had it, 9")
    assert result["items"][0]["participants"] == {"mode": "only", "names": ["Kayla"]}


def test_demo_groceries_without_amount_or_names():
    result = demo("groceries")
    assert result["statedTotal"] == "24.00"
    assert result["items"][0]["participants"]["names"] == ["Kayla", "Rui"]


def test_demo_default_with_amount():
    assert demo("lunch was 18")["statedTotal"] == "18.00"
    assert demo("lunch was 18.25")["statedTotal"] == "18.25"


# ------------------------------------------------------------------
# ClaudeLlmClient
# ------------------------------------------------------------------

def claude_response(text=None, stop_reason="end_turn", block_type="text"):
    content = [] if text is None else [SimpleNamespace(type=block_type, text=text)]
    return SimpleNamespace(stop_reason=stop_reason, content=content)


def claude(side_effect):
    sdk = MagicMock()
    sdk.beta.messages.create.side_effect = side_effect
    return ClaudeLlmClient(api_key="sk-test", sdk=sdk), sdk


def test_claude_requires_key():
    with pytest.raises(ValueError, match="ANTHROPIC_API_KEY"):
        ClaudeLlmClient(api_key="")


def test_claude_builds_real_sdk_when_none_given(monkeypatch):
    created = {}

    class FakeAnthropic:
        def __init__(self, **kwargs):
            created.update(kwargs)

    monkeypatch.setattr("anthropic.Anthropic", FakeAnthropic)
    client = ClaudeLlmClient(api_key="sk-test", model="m")

    assert isinstance(client.sdk, FakeAnthropic)
    assert created["api_key"] == "sk-test"
    assert created["max_retries"] == 0


def test_claude_missing_text_block_retries_then_fails():
    client, sdk = claude([
        claude_response(None),
        claude_response("{}", block_type="thinking"),
    ])
    with pytest.raises(LlmError, match="missing structured JSON"):
        parse(client)
    assert sdk.beta.messages.create.call_count == 2


def test_claude_connection_error_retries():
    client, _ = claude([
        ConnectionError("down"),
        claude_response(json.dumps(valid_expense())),
    ])
    assert parse(client)["description"] == "Dinner"


def test_claude_sdk_timeout_class_retries():
    class APITimeoutError(Exception):
        pass

    client, _ = claude([APITimeoutError(), APITimeoutError()])
    with pytest.raises(LlmError, match="Temporary network failure"):
        parse(client)


def test_claude_other_sdk_error_is_not_echoed():
    client, _ = claude([RuntimeError("secret header sk-test")])
    with pytest.raises(LlmError) as info:
        parse(client)
    assert str(info.value) == "LLM_REQUEST_FAILED"


# ------------------------------------------------------------------
# GeminiLlmClient
# ------------------------------------------------------------------

def test_gemini_builds_real_sdk_when_none_given(monkeypatch):
    from google import genai

    created = {}

    class FakeClient:
        def __init__(self, **kwargs):
            created.update(kwargs)

    monkeypatch.setattr(genai, "Client", FakeClient)
    client = GeminiLlmClient(api_key="g-test")

    assert isinstance(client.sdk, FakeClient)
    assert created["api_key"] == "g-test"


def test_gemini_connection_error_retries():
    sdk = MagicMock()
    sdk.models.generate_content.side_effect = [
        TimeoutError(),
        SimpleNamespace(text=json.dumps(valid_expense())),
    ]
    client = GeminiLlmClient(api_key="g-test", sdk=sdk)
    assert parse(client)["payer"] == "ME"


# ------------------------------------------------------------------
# GroqLlmClient
# ------------------------------------------------------------------

def groq(responses):
    queue = list(responses)

    def handler(request):
        item = queue.pop(0)
        if isinstance(item, Exception):
            raise item
        return item

    http = httpx.Client(transport=httpx.MockTransport(handler))
    return GroqLlmClient(api_key="gsk-test", http=http)


def test_groq_builds_httpx_client_when_none_given():
    client = GroqLlmClient(api_key="gsk-test", base_url="https://example.test/v1/")
    assert isinstance(client.http, httpx.Client)
    assert client.url == "https://example.test/v1/chat/completions"
    client.http.close()


def test_groq_malformed_body_counts_as_missing_json():
    client = groq([
        httpx.Response(200, text="not json"),
        httpx.Response(200, json={"choices": []}),
    ])
    with pytest.raises(LlmError, match="missing structured JSON"):
        parse(client)


def test_groq_unexpected_error_is_not_retried():
    client = groq([RuntimeError("boom")])
    with pytest.raises(LlmError) as info:
        parse(client)
    assert str(info.value) == "LLM_REQUEST_FAILED"
