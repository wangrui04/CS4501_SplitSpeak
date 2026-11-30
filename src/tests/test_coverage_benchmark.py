"""Coverage for the benchmark CLI, runner edge cases, and comparator.

Only the fake/scripted LLM is used; no API is called.
"""

import runpy
import subprocess
import sys

import pytest
from fastapi.testclient import TestClient

import benchmark.__main__ as cli
import benchmark.benchmark as bench
from backend.database import create_database, seed_database
from backend.llm import (
    ClaudeLlmClient,
    FakeLlmClient,
    GeminiLlmClient,
    GroqLlmClient,
)
from backend.main import create_app
from benchmark.comparator import categorize, describe
from benchmark.runner import _group_id, run_scenario
from benchmark.schema import Mismatch, Scenario, load_scenarios


def quiet(*args, **kwargs):
    pass


def fake_results():
    return bench.run_benchmark(runs=1, provider="fake", env={}, progress=quiet)


# ------------------------------------------------------------------
# benchmark.py
# ------------------------------------------------------------------

def test_make_llm_builds_each_provider():
    env = {"GROQ_API_KEY": "g", "GEMINI_API_KEY": "m", "ANTHROPIC_API_KEY": "a"}

    groq = bench.make_llm("groq", "model-x", env)
    assert isinstance(groq, GroqLlmClient)
    groq.http.close()
    assert isinstance(bench.make_llm("gemini", "model-y", env), GeminiLlmClient)
    assert isinstance(bench.make_llm("claude", "model-z", env), ClaudeLlmClient)


def test_commit_sha_unknown_without_git(monkeypatch):
    def no_git(*args, **kwargs):
        raise OSError("git missing")

    monkeypatch.setattr(subprocess, "run", no_git)
    assert bench.commit_sha() == "unknown"


def test_latest_results(tmp_path):
    with pytest.raises(FileNotFoundError):
        bench.latest_results(tmp_path)

    (tmp_path / "2026-01-01.json").write_text("{}")
    (tmp_path / "2026-02-01.json").write_text("{}")
    assert bench.latest_results(tmp_path).name == "2026-02-01.json"


# ------------------------------------------------------------------
# __main__.py
# ------------------------------------------------------------------

def test_cli_run_writes_results(monkeypatch, tmp_path, capsys):
    seen = {}

    def fake_run(**kwargs):
        seen.update(kwargs)
        return fake_results()

    monkeypatch.setattr(cli, "load_dotenv", quiet)
    monkeypatch.setattr(cli, "run_benchmark", fake_run)
    monkeypatch.setattr(cli, "write_results", lambda results: bench.write_results(results, tmp_path))

    assert cli.main(["run", "--provider", "gemini", "--runs", "1"]) == 0

    assert seen["model"] == cli.DEFAULT_GEMINI_MODEL
    assert seen["runs"] == 1
    assert "wrote" in capsys.readouterr().out
    assert len(list(tmp_path.glob("*.json"))) == 1


def test_cli_run_refused_returns_2(monkeypatch, capsys):
    monkeypatch.setattr(cli, "load_dotenv", quiet)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("CI", raising=False)

    assert cli.main(["run", "--provider", "claude"]) == 2
    assert "ANTHROPIC_API_KEY is not set" in capsys.readouterr().err


def test_cli_report_given_and_latest(monkeypatch, tmp_path, capsys):
    path = bench.write_results(fake_results(), tmp_path)

    assert cli.main(["report", str(path)]) == 0
    assert path.with_suffix(".md").exists()

    monkeypatch.setattr(cli, "latest_results", lambda: path)
    assert cli.main(["report"]) == 0
    assert "B1" in capsys.readouterr().out


@pytest.mark.filterwarnings("ignore::RuntimeWarning")
def test_module_entry_point_exits_with_status(monkeypatch, tmp_path):
    path = bench.write_results(fake_results(), tmp_path)
    monkeypatch.setattr(sys, "argv", ["benchmark", "report", str(path)])

    with pytest.raises(SystemExit) as info:
        runpy.run_module("benchmark.__main__", run_name="__main__")

    assert info.value.code == 0


# ------------------------------------------------------------------
# comparator.py
# ------------------------------------------------------------------

@pytest.fixture
def scenario():
    return load_scenarios("official")[0]


def test_describe_prompt_count():
    mismatch = Mismatch(field="promptCount", expected=5, actual=6)
    assert describe([mismatch]) == "used 6 prompts (max 5)"


def test_categorize_branches(scenario):
    settlement = Mismatch(field="settlement", expected="a", actual="b")
    correction = scenario.model_copy(update={"categories": ["amounts", "correction"]})

    assert categorize(scenario, "prompt limit: none", []) == "prompt limit"
    assert categorize(scenario, None, [settlement]) == "settlement"
    assert categorize(correction, "no final preview", []) == "correction"


# ------------------------------------------------------------------
# runner.py
# ------------------------------------------------------------------

def make_scenario(texts, **extra):
    return Scenario.model_validate({
        "id": "T1",
        "label": "Test",
        "turns": [{"text": text, "send": "always"} for text in texts],
        "expected": {
            "shares": {"Sarah": 1000, "Kayla": 1000, "Rui": 1000},
            "paid": {"Sarah": 3000, "Kayla": 0, "Rui": 0},
            "settlement": [],
            "expectedPrompts": 1,
        },
        "categories": ["amounts"],
        **extra,
    })


def open_question(text):
    return {
        "description": "Dinner", "payer": None, "items": [], "charges": [],
        "statedTotal": None,
        "openQuestions": [{"field": "payer", "question": text}],
    }


def test_group_id_unknown_group():
    db = create_database(":memory:")
    seed_database(db)
    client = TestClient(create_app(db=db, session_secret="x" * 40))
    client.post("/api/session", json={"name": "Sarah"})

    with pytest.raises(ValueError, match="Unknown group"):
        _group_id(client, "Nowhere")


def test_runner_stops_at_prompt_limit():
    llm = FakeLlmClient([open_question(f"Question {n}?") for n in range(6)])
    result = run_scenario(make_scenario([f"turn {n}" for n in range(6)]), llm)

    assert result.passed is False
    assert result.failureReason.startswith("prompt limit")
    assert result.failureCategory == "prompt limit"


def test_runner_records_http_errors():
    result = run_scenario(make_scenario(["   "]), FakeLlmClient([]))

    assert result.passed is False
    assert result.failureReason == "HTTP 400: Message cannot be empty"
    assert result.transcript == [{"user": "   ", "status": 400}]


def test_runner_fails_when_preview_shown_instead_of_question():
    preview_json = {
        "description": "Dinner", "payer": "ME",
        "items": [{
            "name": "Dinner", "quantity": 1, "unitPrice": "30.00",
            "participants": {"mode": "all", "names": []},
        }],
        "charges": [], "statedTotal": "30.00", "openQuestions": [],
    }
    scenario = Scenario.model_validate({
        "id": "T2", "label": "Must ask",
        "turns": [{"text": "I paid $30 for dinner", "send": "always"}],
        "behavior": {"mustEndWithQuestion": True},
    })

    result = run_scenario(scenario, FakeLlmClient([preview_json]))

    assert result.passed is False
    assert result.failureReason == "showed a preview instead of asking"
    assert result.behaviorObserved == "did not ask"


# ------------------------------------------------------------------
# schema.py
# ------------------------------------------------------------------

def test_scenario_first_turn_must_always_send():
    with pytest.raises(ValueError, match="first turn"):
        make_scenario([], turns=[{"text": "hi", "send": "if_asked"}])


def test_scenario_rejects_unknown_category():
    with pytest.raises(ValueError, match="unknown categories"):
        make_scenario(["hi"], categories=["vibes"])
