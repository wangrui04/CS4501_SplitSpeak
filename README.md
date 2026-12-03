# SplitSpeak AI — Conversational Expense Assistant

**CS 4501: Software Engineering Final Project**

## Try SplitSpeak

**[Launch the live app — https://cs4501-splitspeak.onrender.com/](https://cs4501-splitspeak.onrender.com/)**

No local installation is required. Select a demo profile, choose a group, and add an expense using the AI assistant or manual entry. This is a course-project demo with name-based sign-in; use fictional expenses rather than sensitive financial information. Payments are recorded for tracking only; the app does not transfer money.

## Project Overview

SplitSpeak is a shared-expense tracking application inspired by Splitwise, with an AI-powered conversational assistant.

The application aims to help users record shared expenses, track group balances, and split complex bills through natural-language instructions instead of manually calculating each person's share.

For example:

> "I paid $42. Kayla and I shared $12 nachos. Rui had a $15 burger, and Kayla had a $15 pasta."

The assistant identifies the payer, items, prices, and participants to produce a structured expense breakdown.

If information is missing or unclear, the assistant asks follow-up questions rather than making assumptions.

**All monetary calculations are performed using deterministic Python code, not the LLM.** Expense allocations must pass validation and be confirmed by the user before they are saved.

---

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | React, JavaScript, Vite |
| Backend | Python, FastAPI |
| Database | SQLite |
| AI Integration | Claude, Gemini, Groq; demo and test-only fake providers |
| Data Validation | Pydantic |
| Unit and Integration Testing | pytest, Vitest, React Testing Library |
| End-to-End Testing | Playwright |
| Deployment | Docker, Render |
| Property-Based Testing | Hypothesis |
| Version Control | Git and GitHub |
| Continuous Integration | GitHub Actions |

The architecture uses a React frontend communicating with a Python FastAPI backend through REST endpoints.

---

## Development Status

SplitSpeak is a deployed, functional course-project application. The following features are implemented on `main`:

- **Conversational expense entry:** multi-turn AI chat, quick examples, clarifying questions, corrections, and itemized previews with user confirmation.
- **Nonblocking prompt target:** five prompts remains the benchmark success criterion, not a hard conversation limit. Users can continue beyond five; the counter keeps increasing.
- **Manual entry:** equal-split form using the same deterministic calculation and validation engine; manual fallback remains available when the AI cannot resolve an expense.
- **Expense calculation:** integer-cent equal, selected-member, itemized, quantity-based, weighted/per-night, multi-payer, refund, and pooled tax/tip splits.
- **Expense management:** view saved itemized details and who owes whom, edit existing expenses, and soft-delete or restore expenses as their creator, including an Undo option.
- **Group management:** create groups, add members, owner-controlled removal and deletion, leave groups, and automatic ownership transfer when an owner leaves. Outstanding balances must be settled before applicable removal, departure, or group deletion actions.
- **Settle up:** record full or partial repayments, view payment history, and send in-app reminders with unread notifications. No actual money is transferred.
- **Group dashboard:** month-grouped expenses, simplified debts, group balance summaries, friend lists, and signed name-based demo sessions.
- **Validation and security:** grounding checks against user messages, protected endpoints, rate limits, input sanitization, CORS restrictions, security headers, and log redaction.
- **Testing and evaluation:** backend and frontend unit/integration tests, Playwright end-to-end tests, and a benchmark runner for B1–B5.

Deleted expenses and archived groups preserve historical records. Balance-changing operations are validated to prevent recreating outstanding debts for former members.

**Note:** Passing automated tests establishes the tested behavior, not guaranteed accuracy of live AI responses. See [Alpha Results](docs/alpha-results.md) for the recorded benchmark evidence and limitations.

---

## Developer Setup

For installation instructions, environment configuration, local development, troubleshooting, and testing commands, see:

**[SETUP.md](SETUP.md)**

The guide covers:

- Installing Python, Node.js, and npm
- Cloning the repository
- Setting up the Python virtual environment
- Installing dependencies
- Configuring environment variables
- Running the full application locally
- Running automated tests

---

## Running the Application Locally

The application consists of a FastAPI backend and a React frontend. Run each in a separate terminal:

### 1. Start the Backend API (Terminal 1)

From the project root:

```bash
PYTHONPATH=src .venv/bin/python -m uvicorn backend.main:get_app --factory --port 8000 --reload
```

- The API server runs at `http://127.0.0.1:8000`.
- The SQLite database is automatically created and seeded with sample groups (`Apartment 4B` and `Weekend trip`).
- If `ANTHROPIC_API_KEY` is provided in `.env`, the assistant connects to Claude. Otherwise, a built-in demo assistant handles sample splitting scenarios out of the box.

### 2. Start the React Frontend (Terminal 2)

In a second terminal:

```bash
cd src/frontend
npm run dev
```

*(Or from the repository root: `npm --prefix src/frontend run dev`)*.

- The Vite dev server starts at `http://localhost:5173`.
- API calls to `/api/*` are automatically proxied to `http://127.0.0.1:8000`.

### 3. Open in Your Browser

Navigate to **[http://localhost:5173](http://localhost:5173)**:

1. **Sign in:** Pick a user (e.g. **Sarah**, **Kayla**, or **Rui**) and click **Continue as...**.
2. **Dashboard:** View group balances, active group details, and friend lists.
3. **Add an Expense:** Click **+ Add an expense** and either click quick examples (*Try restaurant split*, *Try Cabin Chaos*) or describe your expense in natural language.
4. **Confirm:** Review the itemized breakdown and confirm the expense to update balances live.
5. **Manage expenses:** Open a saved expense to inspect or edit it. Its creator can delete it, undo the deletion, or restore it from Deleted expenses.
6. **Manage groups:** Use Group settings to remove members, leave, or delete a group when permitted; use Add member to expand the roster.
7. **Settle up:** Record a repayment or send a reminder, and review Payments in the sidebar.

---

## Project Structure

Selected source files and directories (not an exhaustive listing):

```text
CS4501_SplitSpeak/
├── .github/workflows/ci.yml
├── docs/                     # API, benchmarks, alpha and red-team documentation
├── src/
│   ├── backend/
│   │   ├── main.py           # FastAPI application and chat
│   │   ├── config.py         # Model, prompt and limits
│   │   ├── schemas.py        # Pydantic data models
│   │   ├── llm.py            # LLM providers
│   │   ├── pipeline.py       # Conversational processing
│   │   ├── grounding.py      # Checks against user-provided information
│   │   ├── allocation.py     # Deterministic expense calculations
│   │   ├── validator.py
│   │   ├── database.py
│   │   ├── repository.py
│   │   ├── expense_split.py  # Saved expense operations
│   │   ├── group_management.py
│   │   ├── manual.py
│   │   ├── settlement.py     # Simplified debt calculations
│   │   ├── settle_up.py      # Repayments and reminders
│   │   ├── security.py
│   │   └── fixtures/         # Test-only LLM fixtures
│   ├── benchmark/           # Runner, scenarios, comparator and reports
│   ├── frontend/
│   │   ├── app/              # React UI, API helpers and unit tests
│   │   │   ├── App.jsx
│   │   │   ├── api.js
│   │   │   └── components/
│   │   ├── e2e/              # Playwright tests
│   │   ├── package.json
│   │   └── playwright.config.js
│   ├── demo/                 # Original HTML prototype
│   └── tests/                # Backend and benchmark tests
├── Dockerfile
├── README.md
├── SETUP.md
├── requirements.txt
├── pytest.ini
├── .env.example
└── .gitignore
```

The original HTML prototype is preserved in `src/demo/` as a reference for frontend development.

The React interface lives in `src/frontend/`.

---

## Core Features

### 1. Conversational Expense Entry

Users can describe shared expenses in natural language.

The AI assistant is designed to extract:

- Payer
- Purchased items and quantities
- Individual item prices
- Participants
- Excluded group members
- Tax, tip, and additional charges
- Instructions for splitting expenses

The extracted information is converted into structured data for further validation and calculation.

### 2. Expense Splitting

The Python allocation engine calculates each person's share.

Supported calculation scenarios include:

- Weighted and per-night splits, multiple payers, and refunds
- Equal splitting
- Splitting among selected participants
- Itemized expenses with different participants
- Different item quantities
- Participant exclusions
- Equal or proportional allocation of additional charges

All calculations use integer cents to avoid floating-point rounding errors.

The sum of individual shares must equal the full expense total.

### 3. Clarification Questions

The assistant is designed to ask questions when information is missing, contradictory, or ambiguous.

Examples include:

- "Who paid for this expense?"
- "How much were the nachos?"
- "Did you mean Rui?"
- "Should the tip be split equally or proportionally?"

The conversation pipeline retains previous messages so users do not need to restate their entire expense. Users may continue beyond five prompts without a prompt-limit warning; the counter tracks the actual number of user prompts. The existing rate limiter and genuine unresolved-response handling still apply.

### 4. Expense Validation

The backend validates expenses before saving.

Validation includes checking that:

- The payer belongs to the selected group.
- Participants are valid group members.
- Monetary amounts are valid.
- Individual shares are nonnegative integer amounts in cents.
- No participants are duplicated incorrectly.
- Individual shares add up to the expense total.
- Required information is present.

Invalid expenses are rejected rather than permanently stored.

Before calculating anything, the backend also checks the LLM's reading against what the user actually typed (`src/backend/grounding.py`). These checks are plain code with no second LLM call:

- A payer, or a per-item payer, is kept only if the user tied that person to a payment word ("I paid", "Alex covered it", "paid by Sam"). Otherwise the app asks "Who paid for this expense?".
- Every item price, refund, and tax/tip/fee amount or percent must appear as a number in the user's messages. Otherwise the app asks how much it was.
- If the user says someone paid ("Sarah paid for a pizza") but the LLM's reading has them paying for nothing, the app asks what that person paid for, once.
- If the user mentions tax, tip, or a fee that the LLM dropped, and did not say it was included or that there was none, the app asks how to handle it.

A plain one-name answer ("Rui", "me") to a question that asks only who paid counts as stated. When only one item is missing a payer, the app asks about that item by name ("Who paid for Pizza?"), adding the price when two items share a name ("Who paid for Pizza ($10)?"). The AI is asked to request all missing details in one question, and when it lists several questions they are shown together. The app never asks the same question twice in a row: the second time it asks a clearer version, and if that goes unanswered too, it offers manual entry.

Loans, interest, and repayments aren't shared expenses. When the AI flags a message as one of these (`unsupported` in the parsed output), the app replies on the first turn that it can only split shared expenses and points to Settle up or manual entry, instead of asking questions.

A failed check only asks a question. It never changes an amount or saves anything. The word lists live in `src/backend/config.py`.

### 5. Expense Preview and Confirmation

The intended user workflow is:

1. The user enters an expense manually or through the AI assistant.
2. The application calculates the allocation.
3. The backend validates the result.
4. The frontend displays an itemized breakdown.
5. The user reviews and confirms the breakdown.
6. The confirmed expense is saved.

This workflow is implemented in the frontend. Users can also correct a preview in chat before confirming it.

### 6. Groups and Expense History

SQLite stores information about groups, members, expenses, individual shares, and conversations.

The Alpha prototype includes two sample groups.

**Apartment 4B**
- Sarah
- Kayla
- Rui

**Weekend Trip**
- Sarah
- Kayla
- Rui
- Aly
- Ben

These predefined groups allow the development team to test expense allocation and group management consistently.

### 7. Expense and Group Management

Saved expenses can be opened to inspect itemized costs, individual shares, payments, and settlement transfers. Edits update the existing record and balances. Expense creators can soft-delete and restore expenses; deletion removes an expense from active balances without erasing its history or recorded settlements.

Users can create groups and add members. Group owners can remove other members or archive a group, subject to balance safeguards. Members may leave when their balance is settled; if the owner leaves, ownership transfers to a remaining member. Changes that would recreate a debt for a former member are rejected.

### 8. Settlements and Reminders

Users can record partial or full repayments they receive and inspect payment history. Recorded settlements update outstanding balances without modifying original expense records. In-app reminders notify members of outstanding amounts; no money is transferred and no email or SMS is sent.

### 9. Name-Based Demo Sessions

For the Alpha prototype, users can select their name from a predefined group-member roster.

The backend creates a signed session and protects group-related API endpoints.

This approach is intended for an internal demonstration and is not a replacement for production authentication.

---

## Alpha Development Hypothesis

Our core hypothesis is:

**The AI expense assistant can generate an accurate expense split within 5 user prompts in at least 90% of test attempts across varying levels of complexity.**

### Alpha Testing Plan

| Metric | Target |
|---|---|
| Testers | 3 development team members |
| Scenarios | 5 benchmark scenarios (B1 Basic … B5 Most complex) |
| Total attempts | 15 (3 testers × 5 scenarios) |
| Required successful attempts | 14 |
| Accuracy target | At least 90% |
| Benchmark prompt target | At most 5 user prompts (not an application limit) |

An attempt passes only when every person's cost share, every person's amount paid, and every settlement transfer match the answer key to the cent, within five user prompts.

### Benchmark Scenarios

The prompts and answer keys are in [docs/benchmarks.md](docs/benchmarks.md). Testers copy and paste the prompts, because the typos are part of the test.

1. **B1 Basic:** equal dinner split
2. **B2 Moderate:** everyone pays for their own meal, proportional tax and tip
3. **B3 Intermediate:** shared items, exclusions, quantities, proportional tax and tip
4. **B4 Advanced:** trip with three payers and a per-night house split
5. **B5 Most complex:** trip with per-night lodging, an unprompted correction, and a refund

The original six user-story scenarios (US-01…US-06) are kept as informational benchmark cases.

The recorded November 2 alpha benchmark achieved **14/15 successful attempts (93.3%)**, meeting the 90% target on the frozen Groq configuration. All attempts were conducted by one tester rather than the planned three, and clarifying-question behavior was inconsistent. This is preliminary evidence, not a guarantee of performance on the current deployment. See [the recorded results](docs/alpha-results.md) for methodology, exclusions, and limitations.

See [AlphaTesting.md](docs/AlphaTesting.md) and [UserStories.md](docs/UserStories.md) for more details.

---

## Test-Driven Development

The project follows a **Red–Green–Refactor** development cycle.

### Red — Write Failing Tests

Tests are written based on the acceptance criteria of each GitHub issue.

They are run before implementation to verify the required behavior is not yet satisfied.

### Green — Implement the Feature

The minimum necessary functionality is implemented until the tests pass.

### Refactor — Improve the Implementation

The code is improved for readability, structure, and maintainability while keeping tests passing.

### Running Tests

From the repository root (use `py` on Windows):

```bash
# Backend unit and integration tests (no paid API calls)
python3 -m pytest src/tests/ -v --tb=short

# Frontend unit tests
npm --prefix src/frontend test

# Coverage (install pytest-cov first if needed)
PYTHONPATH=src python3 -m pytest src/tests --cov=src/backend --cov-report=term-missing
npm --prefix src/frontend run test -- --coverage

# End-to-end smoke tests (first run: npx playwright install chromium)
npm --prefix src/frontend run test:e2e
```

The E2E tests start their own backend with `LLM_PROVIDER=fake`, which returns scripted responses from `src/backend/fixtures/llm_fixtures.json`. That setting is **test-only** and never the default.

### Running the Benchmark

```bash
# Live run against Claude (needs ANTHROPIC_API_KEY; refuses to run in CI)
PYTHONPATH=src python3 -m benchmark run --runs 3 --model claude-sonnet-5-5

# Offline smoke run with the scripted fixtures (no API calls)
PYTHONPATH=src python3 -m benchmark run --provider fake --runs 1

# Markdown report for the latest results file
PYTHONPATH=src python3 -m benchmark report
```

Results are written to `src/benchmark/results/<timestamp>.json`. Add `--include-informational` to also run the US-01…US-06, messy-phrasing, and first-person cases. Those are excluded from pass rates.

### Test Organization

| Test File | Coverage |
|---|---|
| `test_setup.py` | Project structure, dependencies, configuration, and documentation |
| `test_expense.py` | Expense models, allocation, rounding, and edge cases |
| `test_trip_allocation.py` | Weighted splits, per-item payers, refunds, pooled tax/tip |
| `test_settlement.py` | Net settlement (benchmark keys as vectors) and group balances API |
| `test_validator.py` | Validation of expense data and allocations |
| `test_grounding.py` | Payer, amount, and tax/tip checks against the user's own text |
| `test_backend.py` | Database, persistence, groups, sessions, and API endpoints |
| `test_manual_entry.py` | Manual-entry endpoint |
| `test_edit_expense.py`, `test_expense_soft_delete.py` | Saved expense details, edits, deletion and restoration |
| `test_group_management.py`, `test_group_removal.py`, `test_delete_management_coverage.py` | Group operations, authorization and balance safeguards |
| `test_settle_up.py` | Repayments and reminders |
| `src/frontend/app/**/*.test.jsx` and `*.test.js` | React behavior and API helpers |
| `src/frontend/e2e/` | Browser smoke, editing and settlement flows |
| `test_security.py` | Rate limiting, prompt-injection hardening, CORS, headers, redaction |
| `test_first_person.py` | "I" / "me" resolution for every signed-in user |
| `test_us06_messy.py` | Messy language and typo handling |
| `test_llm.py` | Mock LLM, Claude integration, retries, and conversation processing |
| `test_benchmark_runner.py` | Benchmark comparator, runner flow, answer-key sanity, verbatim prompts |
| `test_benchmark_report.py` | Benchmark report rendering (snapshot) |

### Latest Verified CI Results

As of December 2, 2026, the [main-branch CI run](https://github.com/wangrui04/CS4501_SplitSpeak/actions/runs/46926404374) passed all three suites after the deletion-management and prompt-target PRs were merged:

| Suite | Passed |
|---|---:|
| Backend pytest | 723 |
| Frontend Vitest | 260 |
| Playwright E2E | 8 |
| **Total** | **991** |

Automated tests use controlled LLM responses. Live model accuracy is evaluated separately. Coverage can be reproduced using the commands above; CI pass counts alone do not establish coverage percentages.

---

## AI Integration Architecture

The AI assistant is responsible for interpreting natural-language expense descriptions.

It is not responsible for performing the final financial calculations.

The processing pipeline is:

```text
User enters expense description
             |
             v
    Configured LLM provider
             |
             v
 Structured expense information
             |
             v
    Pydantic validation
             |
             v
   Grounding / clarification
             |
             v
  Python allocation engine
             |
             v
   Allocation validation
             |
             v
      Expense preview
             |
             v
      User confirmation
             |
             v
        SQLite database
```

The automated tests use a fake LLM implementation to validate the pipeline without requiring live API calls.

Live-provider accuracy on the five official benchmark scenarios is evaluated separately.

---

## Development Workflow

The team uses GitHub issues to organize feature development and testing requirements.

Recommended workflow:

1. Select an assigned GitHub issue.
2. Create a feature branch.
3. Write tests based on the acceptance criteria.
4. Confirm the tests initially fail.
5. Implement the required functionality.
6. Run the relevant tests.
7. Refactor as necessary.
8. Open a pull request.
9. Request teammate review before merging.

Before submitting a pull request, developers should verify that:

- Relevant tests pass.
- Changes satisfy the linked GitHub issue.
- No sensitive credentials are included.
- AI-generated code has been reviewed.
- Documentation is updated when necessary.

---

## Security and Environment Variables

The project uses environment variables for development configuration.

Configuration variables are documented in `.env.example`:

```env
ANTHROPIC_API_KEY=
LLM_MODEL=            # defaults to claude-sonnet-5-5
SESSION_SECRET=
WEB_ORIGINS=http://localhost:5173
```

`LLM_PROVIDER` can be set to `demo` (built-in demo assistant, the default without an API key), `claude`, `gemini`, `groq`, or `fake` (test-only scripted fixtures).

**Free option: Gemini.** Get a free key at [aistudio.google.com](https://aistudio.google.com), then start the backend with:

```bash
export LLM_PROVIDER=gemini
export GEMINI_API_KEY=...your key...
PYTHONPATH=src .venv/bin/python -m uvicorn backend.main:get_app --factory --port 8000
```

It uses `gemini-2.5-flash` by default (override with `GEMINI_MODEL`), with the same system prompt, schema, validation, and calculations as the Claude path. Free-tier daily request limits are low, so each tester should use their own key.

**Free option: Groq.** Get a free key at [console.groq.com](https://console.groq.com) (no credit card), then start the backend with `LLM_PROVIDER=groq` and `GROQ_API_KEY=...`. It uses `openai/gpt-oss-120b` by default (override with `GROQ_MODEL`) through Groq's OpenAI-compatible API, with the same prompt, schema, validation, and calculations.

Actual values belong in a local `.env` file.

**Never commit real API keys, passwords, or session secrets to GitHub.**

Automated LLM tests use mock responses and do not require a live Anthropic API key.

For setup and environment configuration, refer to [SETUP.md](SETUP.md).

---

## Future Development

Potential future work includes:

- Repeat live-model benchmarks with multiple independent testers and a documented configuration.
- Expand external user testing and compare usability with conventional expense trackers.
- Introduce production-grade authentication before handling real personal financial data.
- Explore additional input methods such as voice or receipt capture.

---

## Project Documentation

- [Developer Setup](SETUP.md)
- [Alpha Testing Plan](docs/AlphaTesting.md)
- [User Stories](docs/UserStories.md)
- [Alpha Validation Decision](docs/alpha-validation-decision.md)
- [Benchmark Scenarios B1–B5](docs/benchmarks.md)
- [Alpha Results](docs/alpha-results.md)
- [Alpha Submission Checklist and Activities Draft](docs/alpha-submission.md)
- [API Reference](docs/api.md)
- [Red-team response](docs/red_teaming_response.md)
- [Alpha session notes](docs/alpha-session-notes.md)

Additional planning and development tasks are tracked through GitHub issues.

---

## Course Information

**Course:** CS 4501 — Software Engineering  
**Project:** SplitSpeak — Conversational Expense Assistant  
**Development Stage:** Deployed course-project application
