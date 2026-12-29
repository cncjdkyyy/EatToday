import pytest
from backend.rooms import constraints, feedback_bias
from backend.rules import rank, seed, generate
from tests.test_api import client, a, b, call, signup, room


def test_member_average_seven_vs_one():
    members = {
        str(i): dict(avoid=[], taste=["偏辣" if i < 7 else "清淡"], cap=None)
        for i in range(8)
    }
    rows = rank(seed(), constraints(dict(members=members, budget=20000)))
    spicy = next(d["score"] for d in rows if d["taste"] == "偏辣")
    mild = next(d["score"] for d in rows if d["taste"] == "清淡")
    assert spicy == pytest.approx(0.506, abs=0.0001)
    assert mild == pytest.approx(0.244, abs=0.0001)


def test_member_duplicate_tags_and_empty_profile():
    p = constraints(
        dict(
            members={
                "a": dict(avoid=[], taste=["偏辣"] * 5, cap=None),
                "b": dict(avoid=[], taste=[], cap=None),
            },
            budget=20000,
        )
    )
    assert next(
        d["score"] for d in rank(seed(), p) if d["taste"] == "偏辣"
    ) == pytest.approx(0.375)


def test_plan_formula_matches_design():
    p = dict(budget=20000, taste=["偏辣"])
    rows = generate(seed(), p, 4)["plans"]
    for x in rows:
        expected = (
            0.35 * x["total"] / p["budget"]
            + 0.30 * sum(d["score"] for d in x["items"]) / 4
            + 0.25 * len(x["categories"]) / 4
            + 0.10 * sum(bool(d["ingredients"]) for d in x["items"]) / 4
        )
        assert x["score"] == pytest.approx(expected, abs=0.000001)
    assert [x["score"] for x in rows] == sorted(
        [x["score"] for x in rows], reverse=True
    )


def test_plan_weights_are_configurable(monkeypatch):
    import backend.rules as rules

    monkeypatch.setattr(rules, "plan_weights", (1, 0, 0, 0))
    plans = generate(seed(), dict(budget=10000), 2)["plans"]
    assert all(p["score"] == pytest.approx(p["total"] / 10000) for p in plans)


def test_weight_configuration_validation(monkeypatch):
    from backend.rules import configured_weights

    for v in ["1,0,0", "nan,0,0,1", "-.1,.3,.4,.4", ".1,.1,.1,.1"]:
        monkeypatch.setenv("TEST_WEIGHTS", v)
        with pytest.raises(ValueError):
            configured_weights("TEST_WEIGHTS", "1,0,0,0")


def test_room_feedback_bias_and_rank():
    s = dict(
        members={"1": dict(), "2": dict()},
        feedback={"1:3": "like", "2:3": "like", "1:4": "oppose"},
    )
    assert feedback_bias(s) == {3: 1.0, 4: -0.5}
    p = dict(budget=20000, member_preferences=[{}, {}])
    rows = rank(seed(), p)
    top, bottom = rows[0], rows[-1]
    boosted = rank(seed(), dict(p, feedback={bottom["id"]: 1.0, top["id"]: -1.0}))
    by_id = {d["id"]: d for d in boosted}
    assert (
        by_id[bottom["id"]]["score"] > bottom["score"]
        and "成员喜欢" in by_id[bottom["id"]]["reason"]
    )
    assert (
        by_id[top["id"]]["score"] < top["score"]
        and "成员反对" in by_id[top["id"]]["reason"]
    )


def request_one(c, a, b, *, with_ingredients=False):
    path, s = room(c, a, b)
    dish = next(
        d["id"] for d in s["candidates"] if not with_ingredients or d["ingredients"]
    )
    s = call(
        c, path + "add-requests", dict(plan_version=s["plan_version"], dish_id=dish), b
    )
    return path, s, dish


def test_duplicate_request_is_idempotent(client, a, b):
    path, s, dish = request_one(client, a, b)
    version = s["snapshot_version"]
    again = call(
        client,
        path + "add-requests",
        dict(plan_version=s["plan_version"], dish_id=dish),
        b,
    )
    assert len(again["requests"]) == 1
    assert again["snapshot_version"] == version


def test_approval_preserves_audit_and_required(client, a, b):
    path, s, dish = request_one(client, a, b)
    original = s["plan_version"]
    s = call(
        client,
        path + "add-requests/1",
        dict(plan_version=original, type="approve"),
        a,
        "PUT",
    )
    assert s["requests"][0]["status"] == "已批准"
    assert s["plan_version"] > original
    assert s["phase"] == "反馈中" and not s["plans"]
    assert dish in [d["id"] for d in s["candidates"]]
    assert call(client, path + "snapshot", h=b)["requests"] == s["requests"]
    same = call(
        client,
        path + "add-requests",
        dict(plan_version=s["plan_version"], dish_id=dish),
        b,
    )
    assert len(same["requests"]) == 1
    call(
        client,
        path + "add-requests/1",
        dict(plan_version=original, type="approve"),
        a,
        "PUT",
        409,
    )
    voted = call(client, path + "vote-rounds", dict(plan_version=s["plan_version"]), a)
    assert all(dish in [d["id"] for d in p["items"]] for p in voted["plans"])


def test_rejection_refresh_and_monotonic_ids(client, a, b):
    path, s, dish = request_one(client, a, b)
    s = call(
        client,
        path + "add-requests/1",
        dict(plan_version=s["plan_version"], type="reject", reason="本轮不选"),
        a,
        "PUT",
    )
    s = call(
        client,
        path + "add-requests",
        dict(plan_version=s["plan_version"], dish_id=dish),
        b,
    )
    assert [x["id"] for x in s["requests"]] == [1, 2]
    s = call(client, path[:-1], dict(budget=180), a, "PATCH")
    assert [x["status"] for x in s["requests"]] == ["已拒绝", "已失效"]
    assert s["requests"][0]["reason"] == "本轮不选"
    call(
        client,
        path + "add-requests/2",
        dict(plan_version=s["plan_version"], type="approve"),
        a,
        "PUT",
        400,
    )
    s = call(
        client,
        path + "add-requests",
        dict(plan_version=s["plan_version"], dish_id=dish),
        b,
    )
    assert s["requests"][-1]["id"] == 3


def test_failed_approval_is_atomic(client, a, b):
    path, s = room(client, a, b)
    s = call(client, path[:-1], dict(budget=30, count=1), a, "PATCH")
    dish = next(d for d in call(client, "dishes") if d["price"] > 3000)
    s = call(
        client,
        path + "add-requests",
        dict(plan_version=s["plan_version"], dish_id=dish["id"]),
        b,
    )
    before = call(client, path + "snapshot", h=a)
    call(
        client,
        path + "add-requests/1",
        dict(plan_version=s["plan_version"], type="approve"),
        a,
        "PUT",
        400,
    )
    assert call(client, path + "snapshot", h=a) == before


def test_conditions_restore_and_privacy(client, a, b):
    path, s = room(client, a, b)
    s = call(
        client,
        path + "conditions",
        dict(taste=["清淡"], avoid=["花生"], per_person_budget=40),
        b,
        "PUT",
    )
    mine = next(m for m in s["members"].values() if m.get("submitted"))
    assert (
        mine["cap"] == 4000 and mine["avoid"] == ["花生"] and mine["taste"] == ["清淡"]
    )
    snap = call(client, path + "snapshot", h=b)
    assert snap["members"] == s["members"]
    other = call(client, path + "snapshot", h=a)
    assert all(
        "cap" not in m and "taste" not in m and "avoid" not in m
        for m in other["members"].values()
        if m["name"] == mine["name"]
    )
    assert all(
        d["ingredients"] and "花生" not in d["ingredients"] for d in s["candidates"]
    )


def test_pending_blocks_vote(client, a, b):
    path, s, dish = request_one(client, a, b)
    call(
        client,
        path + "vote-rounds",
        dict(plan_version=s["plan_version"]),
        a,
        status=409,
    )
    assert call(client, path + "snapshot", h=b)["requests"] == s["requests"]


def test_revoke_and_clear_feedback(client, a, b):
    path, s, dish = request_one(client, a, b)
    v = dict(plan_version=s["plan_version"])
    call(client, path + "feedback", dict(**v, dish_id=dish, type="oppose"), b, "PUT")
    s = call(client, path + "add-requests/1", dict(**v, type="approve"), a, "PUT")
    assert list(s["feedback"].values()) == ["oppose"]
    v = dict(plan_version=s["plan_version"])
    call(client, path + "vote-rounds", v, a, status=409)
    call(client, path + "add-requests/1", dict(**v, type="revoke"), b, "PUT", 403)
    s = call(client, path + "add-requests/1", dict(**v, type="revoke"), a, "PUT")
    assert not s["required"] and s["requests"][0]["status"] == "已撤销"
    s = call(
        client,
        path + "feedback",
        dict(plan_version=s["plan_version"], dish_id=dish, type="clear"),
        b,
        "PUT",
    )
    assert not s["feedback"] and not s["feedback_at"]


def test_revalidate_required(client, a, b):
    path, s, dish = request_one(client, a, b, with_ingredients=True)
    ban = next(d for d in s["candidates"] if d["id"] == dish)["ingredients"][0]
    s = call(
        client,
        path + "add-requests/1",
        dict(plan_version=s["plan_version"], type="approve"),
        a,
        "PUT",
    )
    s = call(client, path + "conditions", dict(taste=["偏辣"]), b, "PUT")
    assert s["required"] == [dish]
    s = call(client, path + "conditions", dict(avoid=[ban]), b, "PUT")
    assert not s["required"] and s["requests"][0]["status"] == "已失效"


def test_ready_and_free_mode(client, a, b):
    path, s = room(client, a, b)
    s = call(
        client,
        path + "ready",
        dict(plan_version=s["plan_version"], ready=True),
        b,
        "PUT",
    )
    assert sum(bool(m.get("ready")) for m in s["members"].values()) == 1
    s = call(client, path[:-1], dict(balanced=False, count=3), a, "PATCH")
    assert not s["balanced"] and not any(m.get("ready") for m in s["members"].values())
    meats = [d for d in s["candidates"] if d["category"] == "荤菜"]
    for i, d in enumerate(meats[:2], 1):
        v = dict(plan_version=s["plan_version"])
        call(client, path + "add-requests", dict(**v, dish_id=d["id"]), b)
        s = call(
            client, path + "add-requests/" + str(i), dict(**v, type="approve"), a, "PUT"
        )
    assert len(s["required"]) == 2
    s = call(client, path + "vote-rounds", dict(plan_version=s["plan_version"]), a)
    assert all(set(s["required"]) <= {d["id"] for d in p["items"]} for p in s["plans"])


def test_old_feedback_room(client, a, b):
    from backend.store import Session, Room
    from backend.rooms import upgrade_rooms

    path, s = room(client, a, b)
    with Session.begin() as db:
        r = db.get(Room, s["id"])
        r.state = {k: v for k, v in r.state.items() if k != "candidates"}
    upgrade_rooms()
    snap = call(client, path + "snapshot", h=b)
    assert snap["candidates"] and snap["invite_code"] == s["invite_code"]
    upgrade_rooms()
    assert snap == call(client, path + "snapshot", h=b)


def test_set_recovery_and_retry_limit(client):
    import secrets

    name = secrets.token_hex(6)
    login = call(
        client,
        "auth/register",
        dict(
            username=name,
            password="sample123",
            question="初始密保问题",
            answer="初始密保答案",
        ),
    )
    headers = {"Authorization": "Bearer " + login["token"]}
    settings = dict(question="最喜欢的菜", answer="番茄炒蛋", password="sample123")
    call(
        client,
        "users/me/recovery",
        dict(settings, password="incorrect"),
        headers,
        "PUT",
        403,
    )
    call(client, "users/me/recovery", settings, headers, "PUT")
    assert (
        call(client, "auth/recover/question", dict(username=name))["question"]
        == settings["question"]
    )
    for code in [400] * 5 + [429]:
        call(
            client,
            "auth/recover/reset",
            dict(username=name, answer="错误", password="another123"),
            status=code,
        )


def test_all_candidates_available_without_expand(client, a, b):
    path, s = room(client, a, b)
    assert len(s["candidates"]) > 48
    v = dict(plan_version=s["plan_version"])
    dish = s["candidates"][-1]["id"]
    s = call(client, path + "feedback", dict(**v, dish_id=dish, type="like"), b, "PUT")
    call(client, path + "expand", v, a, status=404)
    s = call(
        client,
        path + "conditions",
        dict(taste=[], avoid=[], per_person_budget=None),
        a,
        "PUT",
    )
    assert dish in [d["id"] for d in s["candidates"]]
    assert any(
        k.endswith(f":{dish}") and val == "like" for k, val in s["feedback"].items()
    )


def test_balanced_slots_and_approval(client, a, b):
    path, s = room(client, a, b)
    s = call(client, path[:-1], dict(count=3), a, "PATCH")
    # 浏览候选时会包含所有符合条件的类别，但审批加菜与生成方案
    # 仍会按所选的荤素搭配约束执行。
    assert {"荤菜", "素菜", "汤羹", "饭类", "西式"} <= {
        d["category"] for d in s["candidates"]
    }
    staple = next(d["id"] for d in call(client, "dishes") if d["category"] == "主食")
    v = dict(plan_version=s["plan_version"])
    call(client, path + "add-requests", dict(**v, dish_id=staple), b)
    call(client, path + "add-requests/1", dict(**v, type="approve"), a, "PUT", 400)
    s = call(client, path + "snapshot", h=b)
    assert s["requests"][0]["status"] == "待处理" and not s["required"]


def test_legacy_empty_ballot(client, a, b):
    from backend.store import Session, Room

    path, s = room(client, a, b)
    s = call(client, path + "vote-rounds", dict(plan_version=s["plan_version"]), a)
    with Session.begin() as db:
        r = db.get(Room, s["id"])
        r.state = {k: v for k, v in r.state.items() if k != "candidates"}
    after = call(
        client,
        path + f"vote-rounds/{s['round_id']}/close",
        dict(plan_version=s["plan_version"]),
        a,
    )
    assert after["phase"] == "反馈中" and after["candidates"] and not after["plans"]


def test_minimum_cost_with_required_and_limits():
    from itertools import combinations
    from backend.rules import minimum_cost

    dishes = [
        dict(id=i, category=cat, price=price, ingredients=[ingredient])
        for i, (cat, price, ingredient) in enumerate(
            [
                ("荤菜", 1200, "鸡"),
                ("荤菜", 900, "虾"),
                ("素菜", 500, "青菜"),
                ("汤羹", 700, "蛋"),
                ("主食", 200, "米"),
                ("素菜", 600, "豆腐"),
            ]
        )
    ]
    for count in (2, 3, 4):
        for required in ([], [0], [4], [1]):
            for balanced in (True, False):
                costs = []
                for group in combinations(dishes, count):
                    if not set(required) <= {d["id"] for d in group} or any(
                        "虾" in d["ingredients"] for d in group
                    ):
                        continue
                    cats = [d["category"] for d in group]
                    if balanced and not (
                        1 <= cats.count("荤菜") <= count // 2
                        and "素菜" in cats
                        and (count < 3 or "汤羹" in cats)
                    ):
                        continue
                    costs.append(sum(d["price"] for d in group))
                assert minimum_cost(
                    dishes, dict(avoid=["虾"], composition=balanced), count, required
                ) == min(costs, default=None)


def test_budget_hint_respects_members(client, a, b):
    path, s = room(client, a, b)
    s = call(client, path[:-1], dict(budget=1), a, "PATCH")
    minimum = s["suggested_budget"]
    assert minimum > 100 and "最低" in s["message"] and not s["candidates"]
    s = call(client, path[:-1], dict(budget=minimum / 100), a, "PATCH")
    assert s["candidates"] and not s["suggested_budget"]
    s = call(client, path + "conditions", dict(per_person_budget=1), b, "PUT")
    assert not s["suggested_budget"] and "人均上限" in s["message"]


# 快速决定、换一批投票方案以及覆盖完整菜库的回归测试。
import secrets
from copy import deepcopy
import pytest
from fastapi.testclient import TestClient
from backend.main import app
from backend.store import Session, Room
from backend.rules import candidates, generate, eligible
from backend.rooms import constraints


@pytest.fixture(scope="module")
def rc_client():
    with TestClient(app) as client:
        yield client


def rc_req(rc_client, path, h, body=None, method=None, status=200):
    r = rc_client.request(
        method or ("POST" if body is not None else "GET"),
        "/api/v1/" + path,
        headers=h,
        json=body,
    )
    assert r.status_code == status, r.text
    return r.json().get("data")


def rc_user(rc_client):
    a = rc_req(
        rc_client,
        "auth/register",
        {},
        dict(
            username=secrets.token_hex(6),
            password="test123456",
            question="哪里",
            answer="上海",
        ),
    )
    return {"Authorization": "Bearer " + a["token"]}


def rc_setup(rc_client, count=3, balanced=True):
    a, b = (rc_user(rc_client), rc_user(rc_client))
    s = rc_req(
        rc_client,
        "rooms",
        a,
        dict(budget=200, count=count, max_members=2, balanced=balanced),
    )
    s = rc_req(rc_client, "rooms/join", b, dict(invite_code=s["invite_code"]))
    return (a, b, s, "rooms/" + str(s["id"]) + "/")


def rc_action(s, **extra):
    return dict(
        snapshot_version=s["snapshot_version"],
        plan_version=s["plan_version"],
        key=secrets.token_hex(8),
        **extra,
    )


def rc_sets(s):
    return {tuple(sorted((d["id"] for d in p["items"]))) for p in s["plans"]}


def test_full_catalogue_and_rotated_candidate_front(rc_client):
    a, b, s, path = rc_setup(rc_client)
    dishes = rc_req(rc_client, "dishes", a)
    assert {d["id"] for d in s["candidates"]} == {
        d["id"] for d in dishes if d["price"] <= s["limit"]
    }
    assert any((d["id"] > 220 for d in s["candidates"]))
    fronts = []
    for _ in range(3):
        s = rc_req(
            rc_client,
            path + "conditions",
            a,
            dict(snapshot_version=s["snapshot_version"], avoid=["花生"]),
            "PUT",
        )
        fronts.append(tuple((d["id"] for d in s["candidates"][:6])))
        assert all((eligible(d, ["花生"]) for d in s["candidates"]))
    assert len(set(fronts)) > 1


def test_refresh_replaces_shared_ballot_preserves_preferences_and_rejects_stale(
    rc_client,
):
    a, b, s, path = rc_setup(rc_client)
    target = s["candidates"][0]["id"]
    s = rc_req(
        rc_client,
        path + "feedback",
        b,
        dict(plan_version=s["plan_version"], dish_id=target, type="oppose"),
        "PUT",
    )
    s = rc_req(rc_client, path + "vote-rounds", a, dict(plan_version=s["plan_version"]))
    s = rc_req(
        rc_client,
        path + "votes/me",
        b,
        dict(
            plan_version=s["plan_version"],
            round_id=s["round_id"],
            plan_id=s["plans"][0]["id"],
        ),
        "PUT",
    )
    before = deepcopy(s)
    body = rc_action(s)
    rc_req(rc_client, path + "plans/refresh", b, body, status=403)
    after = rc_req(rc_client, path + "plans/refresh", a, body)
    assert not rc_sets(before).intersection(rc_sets(after))
    assert (
        not after["votes"]
        and after["phase"] == "投票中"
        and (after["round_id"] > before["round_id"])
    )
    assert (
        after["feedback"] == before["feedback"]
        and after["required"] == before["required"]
    )
    assert all((d["id"] != target for p in after["plans"] for d in p["items"]))
    assert (
        rc_req(rc_client, path + "plans/refresh", a, body)["round_id"]
        == after["round_id"]
    )
    rc_req(
        rc_client,
        path + "votes/me",
        b,
        dict(
            plan_version=before["plan_version"], round_id=before["round_id"], plan_id=1
        ),
        "PUT",
        409,
    )
    assert rc_sets(rc_req(rc_client, path + "snapshot", b)) == rc_sets(after)


def test_exhausted_refresh_leaves_ballot_unchanged(rc_client):
    a, b, s, path = rc_setup(rc_client, count=1, balanced=False)
    with Session.begin() as db:
        row = db.get(Room, s["id"])
        state = deepcopy(row.state)
        state["candidates"] = state["candidates"][:1]
        row.state = state
    s = rc_req(rc_client, path + "snapshot", a)
    s = rc_req(rc_client, path + "vote-rounds", a, dict(plan_version=s["plan_version"]))
    with Session.begin() as db:
        row = db.get(Room, s["id"])
        state = deepcopy(row.state)
        state["plan_seen"] = [[d["id"]] for d in rc_req(rc_client, "dishes", a)]
        row.state = state
    s = rc_req(rc_client, path + "snapshot", a)
    before = deepcopy(s)
    rc_req(rc_client, path + "plans/refresh", a, rc_action(s), status=409)
    after = rc_req(rc_client, path + "snapshot", a)
    assert (
        after["snapshot_version"] == before["snapshot_version"]
        and after["plans"] == before["plans"]
    )


def test_quick_preview_then_confirm_is_persistent_and_idempotent(rc_client):
    a, b, s, path = rc_setup(rc_client)
    body = rc_action(s)
    rc_req(rc_client, path + "quick-plan", b, body, status=403)
    s = rc_req(rc_client, path + "quick-plan", a, body)
    assert s["phase"] == "反馈中" and (not s["history"])
    key = s["quick_preview"]["key"]
    assert (
        rc_req(rc_client, path + "quick-plan", a, body)["snapshot_version"]
        == s["snapshot_version"]
    )
    saved = rc_req(rc_client, path + "quick-confirm", a, dict(rc_action(s), key=key))
    assert (
        saved["phase"] == "已保存"
        and len(saved["history"]) == 1
        and saved["history"][0]["quick"]
    )
    assert (
        rc_req(rc_client, path + "quick-confirm", a, dict(rc_action(saved), key=key))[
            "snapshot_version"
        ]
        == saved["snapshot_version"]
    )
    assert rc_req(rc_client, "records", a) == []
    assert len(rc_req(rc_client, path + "snapshot", b)["history"]) == 1


def test_quick_obeys_budget_bans_oppose_and_pending_requests(rc_client):
    a, b, s, path = rc_setup(rc_client)
    s = rc_req(
        rc_client,
        path + "conditions",
        b,
        dict(avoid=["花生"], per_person_budget=50),
        "PUT",
    )
    target = s["candidates"][0]["id"]
    s = rc_req(
        rc_client,
        path + "feedback",
        b,
        dict(plan_version=s["plan_version"], dish_id=target, type="oppose"),
        "PUT",
    )
    s = rc_req(rc_client, path + "quick-plan", a, rc_action(s))
    preview = s["quick_preview"]["plan"]
    assert preview["total"] <= 10000 and all(
        (eligible(d, ["花生"]) and d["id"] != target for d in preview["items"])
    )
    key = s["quick_preview"]["key"]
    blocked = preview["items"][0]["id"]
    s = rc_req(
        rc_client,
        path + "feedback",
        b,
        dict(plan_version=s["plan_version"], dish_id=blocked, type="oppose"),
        "PUT",
    )
    rc_req(
        rc_client, path + "quick-confirm", a, dict(rc_action(s), key=key), status=409
    )
    s = rc_req(
        rc_client,
        path + "add-requests",
        b,
        dict(plan_version=s["plan_version"], dish_id=s["candidates"][-1]["id"]),
    )
    rc_req(rc_client, path + "quick-plan", a, rc_action(s), status=409)


def test_quick_stale_preview_and_manual_menu_are_not_overwritten(rc_client):
    a, b, s, path = rc_setup(rc_client)
    s = rc_req(rc_client, path + "quick-plan", a, rc_action(s))
    key = s["quick_preview"]["key"]
    old = rc_action(s)
    s = rc_req(rc_client, path + "conditions", b, dict(avoid=["虾"]), "PUT")
    rc_req(rc_client, path + "quick-confirm", a, dict(old, key=key), status=409)
    rc_req(
        rc_client, path + "quick-confirm", a, dict(rc_action(s), key=key), status=409
    )
    s = rc_req(
        rc_client,
        path + "table",
        a,
        dict(
            operation="add",
            snapshot_version=s["snapshot_version"],
            key=secrets.token_hex(8),
            dish_id=s["candidates"][0]["id"],
        ),
    )
    rc_req(rc_client, path + "quick-plan", a, rc_action(s), status=409)
    assert (
        rc_req(rc_client, path + "snapshot", a)["table"]["items"] == s["table"]["items"]
    )


def test_exploration_visits_later_equal_ranked_catalogue_ids():
    dishes = [
        dict(
            id=i,
            name=str(i),
            price=1000,
            category="素菜",
            taste="清淡",
            cuisine="家常",
            ingredients=["青菜"],
        )
        for i in range(1, 81)
    ]
    visited = set()
    for seed in range(8):
        result = generate(dishes, dict(budget=3000, exploration_seed=seed), 3)
        visited.update((d["id"] for p in result["plans"] for d in p["items"]))
    assert max(visited) > 10 and len(visited) > 10


def test_upgrade_expands_legacy_candidates_but_preserves_live_ballot(rc_client):
    from backend.rooms import upgrade_rooms

    a, b, feedback, path = rc_setup(rc_client)
    vote_owner, _, ballot, ballot_path = rc_setup(rc_client)
    ballot = rc_req(
        rc_client,
        ballot_path + "vote-rounds",
        vote_owner,
        dict(plan_version=ballot["plan_version"]),
    )
    with Session.begin() as db:
        row = db.get(Room, feedback["id"])
        state = deepcopy(row.state)
        state.pop("candidate_pool_version", None)
        state["candidates"] = state["candidates"][:6]
        row.state = state
        row = db.get(Room, ballot["id"])
        state = deepcopy(row.state)
        state.pop("candidate_pool_version", None)
        row.state = state
    before = rc_req(rc_client, ballot_path + "snapshot", vote_owner)
    upgrade_rooms()
    upgraded = rc_req(rc_client, path + "snapshot", a)
    assert (
        len(upgraded["candidates"]) == 312 and upgraded["candidate_pool_version"] == 2
    )
    after = rc_req(rc_client, ballot_path + "snapshot", vote_owner)
    assert (
        before["snapshot_version"] == after["snapshot_version"]
        and before["plans"] == after["plans"]
    )
