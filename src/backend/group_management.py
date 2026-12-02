
import sqlite3

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from backend.repository import (
    get_group,
    list_groups,
    list_expenses,
    edit_expense,
    set_expense_deleted,
    remove_group_member,
    archive_group,
)


router = APIRouter()


# ============================================================
# REQUEST SCHEMAS
# ============================================================

class CreateGroupRequest(BaseModel):
    name: str
    members: list[str] = Field(default_factory=list)


class AddMemberRequest(BaseModel):
    name: str


# ============================================================
# GROUP MANAGEMENT HELPERS
# ============================================================

def normalize_member(db, name):
    if not isinstance(name, str):
        raise ValueError("Member name must be a string")

    name = name.strip()

    if not name or len(name) > 80:
        raise ValueError("Member name must be 1-80 characters")

    rows = db.execute(
        "SELECT DISTINCT name FROM group_members"
    ).fetchall()

    for row in rows:
        if row["name"].casefold() == name.casefold():
            return row["name"]

    return name


def create_group(db, name, members):
    name = name.strip()

    if not name or len(name) > 100:
        raise ValueError("Group name must be 1-100 characters")

    if len(members) > 50:
        raise ValueError("Too many members")

    existing = db.execute(
        "SELECT name FROM groups"
    ).fetchall()

    if any(
        row["name"].casefold() == name.casefold()
        for row in existing
    ):
        raise ValueError(
            "A group with this name already exists"
        )

    cleaned = []
    seen = set()

    for raw in members:
        member = normalize_member(db, raw)
        key = member.casefold()

        if key in seen:
            raise ValueError("Duplicate group member")

        cleaned.append(member)
        seen.add(key)

    if not cleaned:
        raise ValueError(
            "A group requires at least one member"
        )

    try:
        with db:
            cursor = db.execute(
                "INSERT INTO groups (name, owner_name) VALUES (?, ?)",
                (name, cleaned[0]),
            )

            group_id = cursor.lastrowid

            for position, member in enumerate(cleaned):
                db.execute(
                    """
                    INSERT INTO group_members
                    (group_id, name, position)
                    VALUES (?, ?, ?)
                    """,
                    (group_id, member, position),
                )

    except sqlite3.IntegrityError:
        raise ValueError(
            "Unable to create group"
        ) from None

    return get_group(db, group_id)


def add_member(db, group_id, name):
    group = get_group(db, group_id)

    if group is None:
        raise ValueError("Group not found")

    member = normalize_member(db, name)

    if any(
        existing.casefold() == member.casefold()
        for existing in group["members"]
    ):
        raise ValueError(
            "Member already belongs to this group"
        )

    if len(group["members"]) >= 50:
        raise ValueError("Group member limit reached")

    try:
        with db:
            db.execute(
                """
                INSERT INTO group_members
                (group_id, name, position)
                VALUES (?, ?, ?)
                ON CONFLICT(group_id, name) DO UPDATE SET removed_at=NULL, position=excluded.position
                """,
                (
                    group_id,
                    member,
                    db.execute("SELECT COALESCE(MAX(position), -1)+1 AS next FROM group_members WHERE group_id=?", (group_id,)).fetchone()["next"],
                ),
            )

    except sqlite3.IntegrityError:
        raise ValueError(
            "Unable to add member"
        ) from None

    return get_group(db, group_id)


# ============================================================
# CREATE GROUP ENDPOINT
# ============================================================

@router.post("/api/groups", status_code=201)
def create_group_endpoint(
    payload: CreateGroupRequest,
    request: Request,
):
    db = request.app.state.db
    current_user = request.session["name"]

    members = [current_user]

    for name in payload.members:
        if name.strip().casefold() == current_user.casefold():
            continue

        members.append(name)

    try:
        return create_group(
            db,
            payload.name,
            members,
        )

    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=str(exc),
        ) from exc


# ============================================================
# ADD MEMBER ENDPOINT
# ============================================================

@router.post(
    "/api/groups/{group_id}/members",
    status_code=201,
)
def add_member_endpoint(
    group_id: int,
    payload: AddMemberRequest,
    request: Request,
):
    db = request.app.state.db
    current_user = request.session["name"]

    group = get_group(db, group_id)

    if group is None:
        raise HTTPException(
            status_code=404,
            detail="Group not found",
        )

    if current_user not in group["members"]:
        raise HTTPException(
            status_code=403,
            detail="Not a member of this group",
        )

    try:
        return add_member(
            db,
            group_id,
            payload.name,
        )

    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=str(exc),
        ) from exc


# ============================================================
# EDIT CONFIRMED EXPENSE ENDPOINT
# ============================================================

@router.put(
    "/api/groups/{group_id}/expenses/{expense_id}"
)
def edit_expense_endpoint(
    group_id: int,
    expense_id: int,
    request: Request,
    payload: dict,
):
    """
    Update an already-confirmed expense.

    A valid signed-in group member is required.
    The expense ID remains unchanged after editing.
    """
    db = request.app.state.db
    current_user = request.session.get("name")

    group = get_group(db, group_id)

    if group is None:
        raise HTTPException(
            status_code=404,
            detail="Group not found",
        )

    if current_user not in group["members"]:
        raise HTTPException(
            status_code=403,
            detail="Not a member of this group",
        )

    try:
        return edit_expense(
            db,
            group_id,
            expense_id,
            payload,
        )

    except LookupError as exc:
        raise HTTPException(
            status_code=404,
            detail=str(exc),
        ) from exc

    except RuntimeError as exc:
        raise HTTPException(
            status_code=409,
            detail=str(exc),
        ) from exc

    except (ValueError, KeyError, TypeError) as exc:
        raise HTTPException(
            status_code=400,
            detail=str(exc),
        ) from exc
# ============================================================
# GET INDIVIDUAL EXPENSE DETAILS
# ============================================================

@router.get("/api/groups/{group_id}/expenses/{expense_id}")
def get_expense_details_endpoint(
    group_id: int,
    expense_id: int,
    request: Request,
):
    db = request.app.state.db
    current_user = request.session.get("name")

    group = get_group(db, group_id)

    if group is None:
        raise HTTPException(
            status_code=404,
            detail="Group not found",
        )

    if current_user not in group["members"]:
        raise HTTPException(
            status_code=403,
            detail="Not a member of this group",
        )

    expenses = list_expenses(db, group_id)

    expense = next(
        (e for e in expenses if e["id"] == expense_id),
        None,
    )

    if expense is None:
        raise HTTPException(
            status_code=404,
            detail="Expense not found",
        )

    return expense

@router.get("/api/groups/{group_id}/deleted-expenses")
def deleted_expenses_endpoint(group_id: int, request: Request):
    db = request.app.state.db
    group = get_group(db, group_id)
    if group is None:
        raise HTTPException(404, "Group not found")
    if request.session.get("name") not in group["members"]:
        raise HTTPException(403, "Not a member of this group")
    return list_expenses(db, group_id, deleted=True)


def change_expense_visibility(group_id, expense_id, request, deleted):
    try:
        return set_expense_deleted(
            request.app.state.db, group_id, expense_id,
            request.session.get("name"), deleted,
        )
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.delete("/api/groups/{group_id}/expenses/{expense_id}")
def delete_expense_endpoint(group_id: int, expense_id: int, request: Request):
    return change_expense_visibility(group_id, expense_id, request, True)


@router.post("/api/groups/{group_id}/expenses/{expense_id}/restore")
def restore_expense_endpoint(group_id: int, expense_id: int, request: Request):
    return change_expense_visibility(group_id, expense_id, request, False)


def group_change(action, *args):
    try:
        return action(*args)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.delete("/api/groups/{group_id}/members/{name:path}")
def remove_member_endpoint(group_id: int, name: str, request: Request):
    return group_change(remove_group_member, request.app.state.db, group_id, request.session.get("name"), name)


@router.post("/api/groups/{group_id}/leave")
def leave_group_endpoint(group_id: int, request: Request):
    actor = request.session.get("name")
    return group_change(remove_group_member, request.app.state.db, group_id, actor, actor, True)


@router.delete("/api/groups/{group_id}")
def archive_group_endpoint(group_id: int, request: Request):
    return group_change(archive_group, request.app.state.db, group_id, request.session.get("name"))
