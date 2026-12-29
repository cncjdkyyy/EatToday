from copy import deepcopy
from fastapi.testclient import TestClient
import pytest
from backend.main import app
from backend.store import Session, Room, RoomSummary
from backend import experience
from tests.test_api import call, signup


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


def setup_room(c, budget=200):
    a, b = signup(c), signup(c)
    r = call(c, "rooms", dict(budget=budget, balanced=False, count=3), a)
    r = call(c, "rooms/join", dict(invite_code=r["invite_code"]), b)
    return a, b, r


def action(c, r, h, operation, key=None, **kw):
    return call(
        c,
        f"rooms/{r['id']}/table",
        dict(
            snapshot_version=r["snapshot_version"],
            operation=operation,
            key=key or __import__("secrets").token_hex(8),
            **kw,
        ),
        h,
    )


def test_extended_foods(c):
    dishes = call(c, "dishes")
    assert len(dishes) == 312
    assert len({d["name"] for d in dishes}) == 312
    assert {"早餐", "面食", "饭类", "西式", "轻食", "火锅", "烧烤", "水果", "饮品"} <= {
        d["category"] for d in dishes
    }
    assert all(
        d["nutrition"]
        and all(
            d["nutrition"].get(k) is not None
            for k in ("energy_kcal", "protein_g", "fat_g", "carbs_g", "source")
        )
        and d["unit"]
        and d["source"]
        for d in dishes
        if d["id"] > 100
    )


def test_table_edit_idempotent_and_versions(c):
    a, b, r = setup_room(c)
    r = action(c, r, a, "add", key="same-add", dish_id=61, quantity=2)
    repeat = action(c, r, a, "add", key="same-add", dish_id=61, quantity=2)
    assert (
        len(repeat["table"]["items"]) == 1
        and repeat["snapshot_version"] == r["snapshot_version"]
    )
    x = r["table"]["items"][0]
    r = action(c, r, a, "update", entry_id=x["id"], quantity=3, locked=True)
    assert r["table"]["items"][0]["quantity"] == 3
    before = deepcopy(r)
    call(
        c,
        f"rooms/{r['id']}/table",
        dict(
            snapshot_version=r["snapshot_version"] - 1,
            operation="remove",
            key="stale",
            entry_id=x["id"],
        ),
        a,
        status=409,
    )
    call(
        c,
        f"rooms/{r['id']}/table",
        dict(
            snapshot_version=r["snapshot_version"],
            operation="remove",
            key="forbidden",
            entry_id=x["id"],
        ),
        b,
        status=403,
    )
    r = action(c, r, a, "remove", entry_id=x["id"])
    assert not r["table"]["items"]
    r = action(c, r, a, "undo")
    assert r["table"]["items"][0]["quantity"] == 3
    r = action(c, r, a, "clear")
    assert not r["table"]["items"]


def test_table_proposal_confirm_and_final_history(c):
    a, b, r = setup_room(c)
    r = action(c, r, b, "propose", dish_id=61, kind="add", quantity=1, text="想吃米饭")
    proposal = r["table"]["proposals"][0]["id"]
    r = action(c, r, a, "accept", proposal_id=proposal)
    r = action(c, r, a, "confirm")
    r = action(c, r, b, "confirm")
    x = r["table"]["items"][0]
    r = action(c, r, a, "update", entry_id=x["id"], quantity=2)
    assert not r["table"]["confirmations"]
    call(
        c,
        f"rooms/{r['id']}/table",
        dict(snapshot_version=r["snapshot_version"], operation="save", key="too-early"),
        a,
        status=409,
    )
    r = action(c, r, a, "confirm")
    r = action(c, r, b, "confirm")
    r = action(c, r, a, "save")
    assert r["table"]["finalized"] and r["history"][-1]["items"][0]["quantity"] == 2
    total = r["history"][-1]["total"]
    r = action(c, r, a, "new-round")
    r = action(c, r, a, "update", entry_id=x["id"], quantity=3)
    assert r["history"][-1]["total"] == total


def test_table_budget_restriction_and_fill(c):
    a, b, r = setup_room(c, budget=80)
    r = action(c, r, a, "add", dish_id=61, quantity=2, locked=True)
    r = action(c, r, a, "fill")
    assert len(r["table"]["items"]) == 3
    assert next(x for x in r["table"]["items"] if x["dish_id"] == 61)["quantity"] == 2
    before = deepcopy(r)
    call(
        c,
        f"rooms/{r['id']}/table",
        dict(
            snapshot_version=r["snapshot_version"],
            operation="add",
            key="expensive",
            dish_id=1,
            quantity=20,
        ),
        a,
        status=400,
    )
    after = call(c, f"rooms/{r['id']}/snapshot", h=a)
    assert after["table"] == before["table"]
    call(c, "users/me/restrictions?ingredient=花生", {}, b)
    after = call(c, f"rooms/{r['id']}/snapshot", h=a)
    call(
        c,
        f"rooms/{r['id']}/table",
        dict(
            snapshot_version=after["snapshot_version"],
            operation="add",
            key="banned",
            dish_id=1,
        ),
        a,
        status=400,
    )


def test_custom_food_and_individual_mode(c):
    a, b, r = setup_room(c)
    r = call(
        c,
        f"rooms/{r['id']}/manage",
        dict(
            snapshot_version=r["snapshot_version"],
            type="settings",
            dining_mode="individual",
            decision="owner",
        ),
        a,
    )
    r = call(
        c,
        f"rooms/{r['id']}/custom-food",
        dict(
            snapshot_version=r["snapshot_version"],
            name="本次牛肉饭",
            price=20,
            ingredients=["牛肉", "米饭"],
            unit="份",
            restaurant="测试餐厅",
        ),
        a,
    )
    custom = r["custom_menu"][0]
    r = action(c, r, a, "add", dish_id=custom["id"], assigned_to=str(r["owner_id"]))
    assert r["table"]["items"][0]["assigned_to"] == str(r["owner_id"])
    r = action(c, r, a, "save")
    assert r["history"][-1]["total"] == 2000


def test_expiry_summary_once_and_records_untouched(c):
    a, b, r = setup_room(c)
    r = action(c, r, a, "add", dish_id=61)
    r = action(c, r, a, "confirm")
    r = action(c, r, b, "confirm")
    r = action(c, r, a, "save")
    call(c, "records", dict(record_date="2026-12-22", dish_id=61, portion=100), a)
    stats_before = call(c, "users/me/room-stats", h=a)
    with Session.begin() as db:
        row = db.get(Room, r["id"])
        s = deepcopy(row.state)
        s["expires_at"] = experience.clock() - 1
        row.state = s
    call(c, "rooms", h=a)
    call(c, "rooms", h=a)
    after = call(c, "users/me/room-stats", h=a)
    assert (
        after["archived"] == stats_before["archived"] + 1
        and after["completed"] == stats_before["completed"] + 1
    )
    with Session() as db:
        assert db.get(Room, r["id"]) is None
    assert call(c, "records?day=2026-12-22", h=a)


def test_close_delete_restore_and_ownership(c):
    a, b, r = setup_room(c)
    owner = r["owner_id"]
    other = next(int(x) for x in r["members"] if int(x) != owner)
    call(
        c,
        f"rooms/{r['id']}/manage",
        dict(snapshot_version=r["snapshot_version"], type="leave"),
        a,
        status=400,
    )
    r = call(
        c,
        f"rooms/{r['id']}/manage",
        dict(snapshot_version=r["snapshot_version"], type="transfer", member_id=other),
        a,
    )
    r = call(
        c,
        f"rooms/{r['id']}/manage",
        dict(snapshot_version=r["snapshot_version"], type="delete"),
        b,
    )
    call(
        c,
        f"rooms/{r['id']}/table",
        dict(
            snapshot_version=r["snapshot_version"],
            operation="add",
            dish_id=61,
            key="deleted",
        ),
        b,
        status=409,
    )
    r = call(
        c,
        f"rooms/{r['id']}/manage",
        dict(snapshot_version=r["snapshot_version"], type="restore"),
        b,
    )
    assert not r.get("deleted_at") and r.get("closed_at")


def test_profile_password_invalidates_sessions(c):
    a = signup(c)
    profile = call(c, "users/me/profile", h=a)
    r = call(c, "rooms", dict(budget=100), a)
    call(c, "users/me/profile", dict(nickname="新的昵称"), a, "PUT")
    snap = call(c, f"rooms/{r['id']}/snapshot", h=a)
    assert snap["members"][str(profile["id"])]["name"] == "新的昵称"
    call(
        c,
        "users/me/password",
        dict(
            current_password="incorrect",
            new_password="newpass123",
            confirm="newpass123",
        ),
        a,
        "PUT",
        403,
    )
    call(
        c,
        "users/me/password",
        dict(
            current_password="12345678", new_password="newpass123", confirm="newpass123"
        ),
        a,
        "PUT",
    )
    call(c, "users/me/profile", h=a, status=401)
    login = call(
        c, "auth/login", dict(username=profile["username"], password="newpass123")
    )
    assert login["token"]


def test_active_table_expiry_and_read_does_not_extend(c, monkeypatch):
    a = signup(c)
    base = experience.clock()
    monkeypatch.setattr(experience, "clock", lambda: base)
    r = call(c, "rooms", dict(budget=100), a)
    assert r["expires_at"] == pytest.approx(base + experience.DAY)
    monkeypatch.setattr(experience, "clock", lambda: base + 60)
    r = call(c, f"rooms/{r['id']}/snapshot", h=a)
    assert r["expires_at"] == pytest.approx(base + experience.DAY)
    r = action(c, r, a, "add", dish_id=61, assigned_to=str(r["owner_id"]))
    assert r["expires_at"] == pytest.approx(base + 60 + 7 * experience.DAY)
    assert r["table"]["items"][0]["assigned_to"] is None
    r = action(
        c,
        r,
        a,
        "update",
        entry_id=r["table"]["items"][0]["id"],
        quantity=2,
        assigned_to=str(r["owner_id"]),
    )
    assert r["table"]["items"][0]["assigned_to"] is None


def test_delete_keeps_readonly_sync_for_restore(c):
    a = signup(c)
    r = call(c, "rooms", dict(budget=100), a)
    token = a["Authorization"].split(" ", 1)[1]
    with c.websocket_connect(f"/api/v1/ws/rooms/{r['id']}") as ws:
        ws.send_text(token)
        assert ws.receive_json()["event"] == "member.online"
        r = call(
            c,
            f"rooms/{r['id']}/manage",
            dict(snapshot_version=r["snapshot_version"], type="delete"),
            a,
        )
        assert ws.receive_json()["event"] == "room.changed"
        r = call(
            c,
            f"rooms/{r['id']}/manage",
            dict(snapshot_version=r["snapshot_version"], type="restore"),
            a,
        )
        assert ws.receive_json()["event"] == "room.changed"
        assert not r.get("deleted_at") and r["closed_at"]
