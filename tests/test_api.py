import os, secrets, time, statistics
from datetime import date
import pytest
from fastapi.testclient import TestClient

os.environ.setdefault(
    "DATABASE_URL", "sqlite:///" + __import__("tempfile").mkdtemp() + "/test.db"
)
from backend.main import app
from backend.store import engine, init, Session, Record
from backend.rules import eligible, seed


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def call(c, path, data=None, h=None, method=None, status=200):
    res = c.request(
        method or ("GET" if data is None else "POST"),
        "/api/v1/" + path,
        json=data,
        headers=h or {},
    )
    assert res.status_code == status, res.text
    return res.json().get("data")


def signup(c):
    body = dict(
        username=secrets.token_hex(6),
        password="12345678",
        question="测试密保问题",
        answer="测试答案",
    )
    a = call(c, "auth/register", body)
    return {"Authorization": "Bearer " + a["token"]}


@pytest.fixture(scope="module")
def a(client):
    return signup(client)


@pytest.fixture(scope="module")
def b(client):
    return signup(client)


def test_menu(client):
    assert len(call(client, "dishes")) == 312
    assert not eligible(seed()[5], ["花生"])
    assert not eligible(seed()[83], ["花生"])


def test_auth(client):
    call(client, "favorites", status=401)
    body = dict(
        username=secrets.token_hex(5),
        password="12345678",
        question="测试密保问题",
        answer="测试答案",
    )
    call(client, "auth/register", body)
    call(client, "auth/register", body, status=409)
    assert call(client, "auth/login", body)["token"]
    call(client, "auth/login", body | dict(password="xxxxxx"), status=401)


def test_edit_taste_preserves_budget(client):
    h = signup(client)
    path = "users/me/preferences"
    call(client, path, dict(minimum=8, budget=18), h, "PUT")
    p = call(client, path, dict(taste=["偏辣"]), h, "PUT")
    assert (p["minimum"], p["budget"]) == (8, 18)
    call(client, path, dict(minimum=19), h, "PUT", 400)
    for endpoint, key in [
        ("recommendations", "items"),
        ("recommendations/random", "candidates"),
    ]:
        rows = call(client, endpoint, dict(slices=8), h)[key]
        assert rows and all(800 <= d["price"] <= 1800 for d in rows)


def test_unlimited_does_not_override_explicit_budget(client):
    h = signup(client)
    call(client, "users/me/preferences", dict(no_budget=True, budget=30), h, "PUT")
    assert len(call(client, "recommendations", {}, h)["items"]) == 312
    assert not call(client, "recommendations", dict(budget=1), h)["items"]


def test_set_has_independent_budget_and_safe_swaps(client):
    h = signup(client)
    call(client, "users/me/preferences", dict(minimum=60, budget=80), h, "PUT")
    result = call(client, "meal-plans", dict(budget=50, count=3, avoid=["花生"]), h)
    assert result["plans"] and all(p["total"] <= 5000 for p in result["plans"])
    allowed = {d["id"] for d in call(client, "dishes") if eligible(d, ["花生"])}
    assert result["candidates"] and all(
        d["id"] in allowed for d in result["candidates"]
    )


def test_active_room_rechecks_restrictions(client):
    owner, guest = signup(client), signup(client)
    path, s = room(client, owner, guest)
    s = call(client, path + "conditions", dict(avoid=["虾"]), guest, "PUT")
    assert s["phase"] == "反馈中" and s["candidates"] and not s["plans"]
    s = call(client, path + "vote-rounds", dict(plan_version=s["plan_version"]), owner)
    assert s["phase"] == "投票中" and s["plans"]
    v = dict(plan_version=s["plan_version"])
    dish = next(d for d in s["plans"][0]["items"] if d["ingredients"])
    vote = dict(**v, round_id=s["round_id"], plan_id=1)
    s = call(client, path + "votes/me", vote, guest, "PUT")
    path_ban = "users/me/restrictions?ingredient=" + dish["ingredients"][0]
    call(client, path_ban, {}, guest)
    new = call(client, path + "snapshot", h=owner)
    assert new["plan_version"] > v["plan_version"] and not new["votes"]
    assert new["phase"] == "反馈中" and not new["plans"]
    assert all(dish["id"] != d["id"] for d in new["candidates"])
    assert all(
        "extra_avoid" not in m for m in new["members"].values() if m["submitted"]
    )
    call(client, path + "confirm", vote, owner, status=409)
    call(client, path_ban, {}, guest, "DELETE")
    s = call(client, path + "snapshot", h=guest)
    assert next(m for m in s["members"].values() if m["submitted"])["avoid"] == ["虾"]
    assert s["plan_version"] > new["plan_version"]


def test_ocr_menu_names_prices_and_conflicts(client):
    h = signup(client)
    call(client, "users/me/restrictions?ingredient=花生", {}, h)
    out = call(
        client,
        "ocr/results/confirm",
        dict(text="宫保鸡丁 26元\n麻辣豆腐 ￥14\n新菜 12.50"),
        h,
    )
    assert out["conflicts"] == ["花生"]
    assert [x["name"] for x in out["items"]] == ["宫保鸡丁", "麻辣豆腐"]
    assert out["entries"][-1] == dict(name="新菜", price="12.50", matched=False)
    assert out["items"][0]["conflicts"] == ["花生"]
    out = call(
        client, "ocr/results/confirm", dict(text="落花生、牛乳", kind="ingredients"), h
    )
    assert out["hits"] == [dict(raw="落花生", canonical="花生")]


def test_nutrition_label_parser_and_record(client):
    from backend.nutrition_label import parse_label

    serving = parse_label(
        "每份（30克）\n能量 500千焦\n蛋白质 4克\n脂肪 2克\n碳水化合物 12克"
    )
    assert serving["basis"] == "serving" and serving["serving_g"] == 30.0
    assert serving["values"]["energy_kcal"] == 119.5
    assert serving["found"] == ["energy_kcal", "protein_g", "fat_g", "carbs_g"]
    direct = parse_label("每100g 能量 430kcal 蛋白质 6g 脂肪 2g 碳水 21g")
    assert not direct["energy_from_kj"] and direct["values"]["energy_kcal"] == 430.0
    partial = parse_label("蛋白质 6克 脂肪 3克 碳水 20克")
    assert partial["missing"] == ["energy_kcal"] and partial["basis_inferred"]

    h = signup(client)
    text = (
        "营养成分表\n项目 每100克 NRV%\n能量 1800千焦 21%\n蛋白质 6.4克 11%\n"
        "脂肪 3.2g 5%\n碳水化合物 21.0克 7%\n钠 120毫克 6%"
    )
    out = call(client, "ocr/results/confirm", dict(text=text, kind="nutrition"), h)
    assert out["kind"] == "nutrition" and out["items"] == [] and out["entries"] == []
    assert out["nutrition"]["basis"] == "100g" and out["nutrition"]["energy_from_kj"]
    assert out["nutrition"]["values"] == dict(
        energy_kcal=430.2, protein_g=6.4, fat_g=3.2, carbs_g=21.0
    )
    day = str(date.today())
    base = dict(record_date=day, dish_name="原味酸奶", category="包装食品", portion=150)
    nutrition = dict(energy_kcal=430.2, protein_g=6.4, fat_g=3.2, carbs_g=21.0)
    row = call(client, "records", base | dict(nutrition=nutrition), h)
    assert row["estimated_kcal"] == 645.3 and row["protein_g"] == 9.6
    assert row["fat_g"] == 4.8 and row["carbs_g"] == 31.5
    assert row["source"] == "包装营养成分表（人工核对）"
    assert row["custom_nutrition"] == nutrition
    assert call(client, "records/summary?day=" + day, h=h)["estimated_kcal"] == 645.3
    analysis = call(client, "records/analysis?day=" + day, h=h)
    assert (
        analysis["complete_count"] == 1 and analysis["totals"]["energy_kcal"] == 645.3
    )
    edited = call(
        client,
        "records/" + str(row["id"]),
        base | dict(portion=200),
        h,
        "PUT",
    )
    assert (
        edited["estimated_kcal"] == 860.4
        and edited["custom_nutrition"]["protein_g"] == 6.4
    )
    call(
        client,
        "records",
        base | dict(nutrition=nutrition | dict(protein_g=120)),
        h,
        status=422,
    )


def test_no_unknown_spin_or_unexplained_failure(client):
    h = signup(client)
    call(
        client,
        "recommendations/random",
        dict(minimum=45, budget=45, slices=8),
        h,
        status=400,
    )
    assert "预算" in call(client, "recommendations", dict(budget=1), h)["message"]


def test_favorite_combo(client):
    h = signup(client)
    spec = dict(budget=200, count=4, required=[3])
    rows = call(client, "meal-plans", spec, h)["plans"]
    assert rows and all(3 in [d["id"] for d in p["items"]] for p in rows)
    call(client, "meal-plans", dict(**spec, avoid=["猪肉"]), h, status=400)


def test_safe_suggestions_and_registration(client):
    body = dict(
        username=secrets.token_hex(6),
        password="12345678",
        nickname="小禾",
        question="测试密保问题",
        answer="测试答案",
    )
    call(client, "auth/register", dict(**body, confirm="wrong"), status=400)
    user = call(client, "auth/register", dict(**body, confirm=body["password"]))
    assert user["nickname"] == "小禾"
    h = {"Authorization": "Bearer " + user["token"]}
    call(client, "users/me/restrictions?ingredient=牛奶", {}, h)
    day = str(date.today())
    call(client, "records", dict(record_date=day, dish_id=61, portion=100), h)
    r = call(client, "records/analysis?day=" + day, h=h)
    assert all("牛奶" not in line for line in r["suggestions"])


def test_save_limits_once(client):
    owner, guest = signup(client), signup(client)
    path, before = room(client, owner, guest)
    url = "users/me/preferences"
    body = dict(avoid=["落花生", "牛乳", "花生"], budget=25)
    saved = call(client, url, body, guest, "PUT")
    assert set(saved["avoid"]) == {"花生", "牛奶"}
    call(client, url, body, guest, "PUT")
    call(client, url, dict(avoid=[], budget=-1), guest, "PUT", 400)
    after = call(client, path + "snapshot", h=owner)
    assert after["plan_version"] == before["plan_version"] + 1
    assert call(client, url, h=guest) == saved


def test_saved_history_and_new_round(client):
    a, b = signup(client), signup(client)
    path, s = room(client, a, b)
    s = call(client, path + "vote-rounds", dict(plan_version=s["plan_version"]), a)
    v = dict(plan_version=s["plan_version"])
    call(
        client,
        path + "votes/me",
        dict(**v, round_id=s["round_id"], plan_id=1),
        b,
        "PUT",
    )
    call(client, path + f"vote-rounds/{s['round_id']}/close", v, a)
    old = call(client, path + "confirm", dict(**v, plan_id=1), a)
    dish = next(d for d in old["history"][0]["items"] if d["ingredients"])
    call(client, "users/me/restrictions?ingredient=" + dish["ingredients"][0], {}, b)
    assert call(client, path + "snapshot", h=a)["phase"] == "已保存"
    new = call(client, path + "plans/generate", {}, a)
    assert new["history"] == old["history"]
    assert new["phase"] == "反馈中" and new["candidates"] and not new["plans"]
    assert all(d["id"] != dish["id"] for d in new["candidates"])


def test_week_and_repeat_import(client):
    h = signup(client)
    for i in (1, 2, 8, 8):
        call(
            client,
            "records",
            dict(record_date=f"2026-12-{i:02d}", dish_id=61, portion=100),
            h | {"Idempotency-Key": f"room-{i}-1-61"},
        )
    query = "?day=2026-12-08&days=7"
    rows = call(client, "records" + query, h=h)
    assert [r["record_date"] for r in rows] == ["2026-12-08", "2026-12-02"]
    assert call(client, "records/summary" + query, h=h)["count"] == 2


def test_a1(client, a):
    call(client, "users/me/restrictions?ingredient=花生", {}, a)
    call(client, "users/me/preferences", dict(taste=["偏辣"], budget=30), a, "PUT")
    rows = call(client, "recommendations", {}, a)["items"]
    assert rows[0]["taste"] == "偏辣" and all(
        x["reason"] and x["price"] <= 3000 and eligible(x, ["花生"]) for x in rows
    )
    assert call(client, "recommendations/random", {}, a)["id"] in [
        x["id"] for x in rows
    ]
    assert not call(client, "recommendations", dict(budget=1), a)["items"]


def test_a2(client, a):
    p = dict(budget=200, people=4, count=4)
    rows = call(client, "meal-plans", p, a)["plans"]
    assert len(rows) >= 2 and all(x["total"] <= 20000 for x in rows)
    ids = [x["id"] for x in rows[0]["items"]]
    new = next(x for x in range(61, 69) if x not in ids)
    r = call(client, "meal-plans/replace", dict(**p, ids=ids, old=ids[0], new=new), a)
    assert r["total"] + r["balance"] == 20000 and new in [x["id"] for x in r["items"]]
    call(
        client,
        "meal-plans/replace",
        dict(**p, ids=ids, old=ids[0], new=1),
        a,
        status=400,
    )


def room(c, a, b):
    r = call(c, "rooms", dict(budget=200, max_members=2), a)
    s = call(c, "rooms/join", dict(invite_code=r["invite_code"]), b)
    return "rooms/" + str(r["id"]) + "/", s


def test_a3_a4(client, a, b):
    path, s = room(client, a, b)
    with client.websocket_connect("/api/v1/ws/" + path[:-1], headers=b) as ws:
        ws.receive_json()
        start = time.perf_counter()
        s = call(
            client,
            path + "conditions",
            dict(per_person_budget=40, taste=["偏辣"]),
            a,
            "PUT",
        )
        assert ws.receive_json()["snapshot_version"] == s["snapshot_version"]
        print("two-user update ms", round((time.perf_counter() - start) * 1000, 2))
        assert s["limit"] == 8000 and s["candidates"] and not s["plans"]
        assert call(client, path + "snapshot", h=b)["plan_version"] == s["plan_version"]
    s = call(client, path + "vote-rounds", dict(plan_version=s["plan_version"]), a)
    assert s["phase"] == "投票中" and s["plans"]
    v = dict(plan_version=s["plan_version"])
    for n in [1, 2, 2]:
        s = call(
            client,
            path + "votes/me",
            dict(**v, round_id=s["round_id"], plan_id=n),
            a,
            "PUT",
        )
    assert list(s["votes"].values()) == [2]
    with client.websocket_connect("/api/v1/ws/" + path[:-1], headers=b) as ws:
        ws.receive_json()
        r = call(client, path + "snapshot", h=b)
        assert r["votes"] == s["votes"] and r["plan_version"] == s["plan_version"]
    s = call(client, path + f"vote-rounds/{s['round_id']}/close", v, a)
    assert s["winners"] == [2]
    assert call(client, path + "confirm", dict(**v, plan_id=2), a)["history"]


def test_expire(client, a, b):
    path, s = room(client, a, b)
    call(
        client,
        path + "vote-rounds",
        dict(plan_version=s["plan_version"]),
        b,
        status=403,
    )
    s = call(client, path + "vote-rounds", dict(plan_version=s["plan_version"]), a)
    v = dict(plan_version=s["plan_version"])
    call(client, path[:-1], dict(budget=100), a, "PATCH")
    call(
        client,
        path + "votes/me",
        dict(**v, round_id=s["round_id"], plan_id=1),
        b,
        "PUT",
        409,
    )
    call(client, path + "snapshot", h=signup(client), status=403)


def test_tie(client, a, b):
    path, s = room(client, a, b)
    for n in [1, 2]:
        s = call(client, path + "vote-rounds", dict(plan_version=s["plan_version"]), a)
        v = dict(plan_version=s["plan_version"], round_id=s["round_id"])
        if n == 2:
            for h, i in [(a, 1), (b, 2)]:
                call(client, path + "votes/me", dict(**v, plan_id=i), h, "PUT")
        r = call(client, path + f"vote-rounds/{v['round_id']}/close", v, a)
        assert sorted(r["winners"]) == ([] if n == 1 else [1, 2])


def test_feedback(client, a, b):
    path, s = room(client, a, b)
    assert s["phase"] == "反馈中" and s["candidates"] and not s["plans"]
    v = dict(plan_version=s["plan_version"], dish_id=s["candidates"][0]["id"])
    for x in ("like", "oppose"):
        s = call(client, path + "feedback", dict(**v, type=x), b, "PUT")
    assert list(s["feedback"].values()) == ["oppose"]
    call(client, path + "add-requests", v, b)
    approved = call(
        client, path + "add-requests/1", dict(**v, type="approve"), a, "PUT"
    )
    assert approved["plan_version"] > v["plan_version"]
    snap = call(client, path + "snapshot", h=a)
    hidden = next(
        d
        for d in call(client, "dishes")
        if d["id"] not in {x["id"] for x in snap["candidates"]}
    )
    call(
        client,
        path + "feedback",
        dict(plan_version=snap["plan_version"], dish_id=hidden["id"], type="like"),
        b,
        "PUT",
        status=400,
    )


def test_feedback_guides_room_plans(client):
    owner, guest = signup(client), signup(client)
    path, s = room(client, owner, guest)
    assert s["candidates"]
    for dish in s["candidates"]:
        s = call(
            client,
            path + "feedback",
            dict(plan_version=s["plan_version"], dish_id=dish["id"], type="like"),
            guest,
            "PUT",
        )
    s = call(client, path + "vote-rounds", dict(plan_version=s["plan_version"]), owner)
    assert s["phase"] == "投票中" and s["plans"]
    assert all(
        "成员喜欢" in dish["reason"] for plan in s["plans"] for dish in plan["items"]
    )


def test_room_composition_hard_rules_and_oppose(client):
    from collections import Counter
    from backend.rules import meal_composition

    owner, guest = signup(client), signup(client)
    for count in (2, 3, 4, 5):
        r = call(client, "rooms", dict(budget=300, max_members=2, count=count), owner)
        s = call(client, "rooms/join", dict(invite_code=r["invite_code"]), guest)
        path = "rooms/%d/" % r["id"]
        assert s["phase"] == "反馈中" and 24 < len(s["candidates"]) <= 312
        s = call(
            client, path + "vote-rounds", dict(plan_version=s["plan_version"]), owner
        )
        assert s["phase"] == "投票中" and s["plans"], (count, s["message"])
        limits = meal_composition(count)
        for plan in s["plans"]:
            items = plan["items"]
            cats = Counter(d["category"] for d in items)
            assert len(items) == count and plan["total"] <= 30000
            assert all(cats[c] >= n for c, n in limits["min"].items())
            assert all(cats[c] <= n for c, n in limits["max"].items())
        # 反对某道候选菜后，所有生成的方案都不再包含它。
        new_owner, new_guest = signup(client), signup(client)
        r2 = call(
            client, "rooms", dict(budget=300, max_members=2, count=count), new_owner
        )
        s2 = call(client, "rooms/join", dict(invite_code=r2["invite_code"]), new_guest)
        path2 = "rooms/%d/" % r2["id"]
        target = s2["candidates"][0]["id"]
        s2 = call(
            client,
            path2 + "feedback",
            dict(plan_version=s2["plan_version"], dish_id=target, type="oppose"),
            new_guest,
            "PUT",
        )
        s2 = call(
            client,
            path2 + "vote-rounds",
            dict(plan_version=s2["plan_version"]),
            new_owner,
        )
        assert s2["plans"]
        assert all(d["id"] != target for plan in s2["plans"] for d in plan["items"])


def test_room_plan_ignores_unbalanced_likes():
    from collections import Counter
    from backend.rules import generate, meal_composition, seed

    menu = seed()
    meat = {d["id"]: 1.0 for d in menu if d["category"] == "荤菜"}
    for count in (2, 3, 4, 5, 6):
        p = dict(
            budget=30000,
            min=0,
            taste=[],
            cuisine=[],
            goal=[],
            avoid=[],
            composition=True,
            feedback=meat,
        )
        result = generate(menu, p, count)
        assert result["plans"], count
        limits = meal_composition(count)
        for plan in result["plans"]:
            items = plan["items"]
            cats = Counter(d["category"] for d in items)
            assert len(items) == count and plan["total"] <= p["budget"]
            assert all(cats[c] >= n for c, n in limits["min"].items())
            assert cats["荤菜"] <= limits["max"]["荤菜"]


def test_a5(client, a, b):
    day = str(date.today())
    meal = dict(record_date=day, portion=100, dish_id=2)
    for i in ["a", "b", "b"]:
        row = call(client, "records", meal, a | {"Idempotency-Key": i})
    path = "records/" + str(row["id"])
    call(client, path, h=b, method="DELETE", status=404)
    call(client, path, meal | dict(portion=50), a, "PUT")
    summary = "records/summary?day=" + day
    assert call(client, summary, h=a)["categories"] == {"荤菜": 2}
    call(client, path, h=a, method="DELETE")
    assert call(client, summary, h=a)["count"] == 1
    assert call(client, summary, h=a)["estimated_kcal"] == 186.0


def test_star(client, b):
    assert call(client, "favorites?dish_id=1", {}, b)
    assert not call(client, "favorites?dish_id=1", {}, b, "DELETE")


def test_a6_fallback(client, a, monkeypatch):
    monkeypatch.setenv("OCR_ENABLED", "0")
    r = client.post(
        "/api/v1/ocr/menu", headers=a, files={"file": ("test.png", b"abc")}
    ).json()["data"]
    assert not r["lines"]
    out = call(
        client, "ocr/results/confirm", dict(id=r["id"], text="宫保鸡丁 26 落花生"), a
    )
    assert out["conflicts"] == ["花生"] and out["items"][0]["id"] == 1


def test_boundary(client, a):
    for v in [0, -1, 1.001]:
        call(client, "rooms", dict(budget=v), a, status=400)
    call(client, "meal-plans", dict(count=9), a, status=422)


def test_latency(client, a):
    print("database", engine.dialect.name)
    for route in ("recommendations", "meal-plans"):
        times = []
        for _ in range(20):
            t = time.perf_counter()
            call(client, route, dict(budget=200, count=8, people=8), a)
            times.append((time.perf_counter() - t) * 1000)
        print(route, "p95 ms", round(sorted(times)[18], 2))
        assert sorted(times)[18] <= 3000


def test_nutrition(client, b):
    day = str(date.today())
    call(client, "records", dict(record_date=day, dish_id=61, portion=150), b)
    r = call(client, "records/summary?days=7&day=" + day, h=b)
    assert r["estimated_kcal"] == 174 and r["sources"]


def test_nutrition_data_all_dishes(client):
    from backend.nutrition import table, RICE_SOURCE

    rows = table()
    dishes = call(client, "dishes")
    assert len(dishes) == 312 and len(rows) == 312
    for d in dishes:
        n = d["nutrition"]
        assert n and n["source"], d["name"]
        for k in ("energy_kcal", "protein_g", "fat_g", "carbs_g"):
            assert n[k] is not None and n[k] >= 0
    assert rows["米饭"]["source"] == RICE_SOURCE


def test_analysis_trend_and_missing(client):
    h = signup(client)
    day = str(date.today())
    empty = call(client, "records/analysis?day=" + day, h=h)
    assert empty["count"] == 0 and not empty["findings"] and empty["suggestions"]
    assert len(empty["trend"]) == 7 and empty["trend"][-1]["date"] == day
    call(client, "records", dict(record_date=day, dish_id=2, portion=200), h)
    call(client, "records", dict(record_date=day, dish_id=61, portion=200), h)
    call(client, "records", dict(record_date=day, dish_name="自制沙拉", portion=100), h)
    r = call(client, "records/analysis?day=" + day, h=h)
    assert r["count"] == 3 and r["estimated_count"] == 2
    assert r["missing"] == ["自制沙拉"]
    assert r["totals"]["energy_kcal"] == 604.0
    assert r["totals"]["protein_g"] == 35.2
    levels = {f["code"]: f["level"] for f in r["findings"]}
    assert set(levels) == {"missing"} and not any("偏低" in x for x in r["suggestions"])
    assert r["trend"][-1]["energy_kcal"] == 604.0
    assert any("自制沙拉" in s for s in r["suggestions"])


def test_recommendation_advice_no_budget(client):
    h = signup(client)
    day = str(date.today())
    call(client, "records", dict(record_date=day, dish_id=61, portion=100), h)
    call(client, "users/me/preferences", dict(taste=["偏辣"], budget=1), h, "PUT")
    limited = call(client, "recommendations", {}, h)
    free = call(client, "recommendations", dict(no_budget=True), h)
    assert all(x["price"] <= 100 for x in limited["items"])
    assert len(free["items"]) == 312
    assert all("预算内" not in x["reason"] for x in free["items"])
    assert free["advice"] and any("蛋白质" in s for s in free["advice"])
    assert any("搭配蛋白质" in x.get("tags", []) for x in free["items"])


def test_random_wheel_slices(client):
    h = signup(client)
    call(client, "users/me/restrictions?ingredient=花生", {}, h)
    r = call(client, "recommendations/random", dict(no_budget=True, slices=8), h)
    rows = r["candidates"]
    assert len(rows) == 8 and r["pick"]["id"] in [x["id"] for x in rows]
    assert len({x["id"] for x in rows}) == 8
    assert all(eligible(x, ["花生"]) and "score" in x for x in rows)
    assert "advice" in r


def test_record_stores_nutrition(client):
    h = signup(client)
    day = str(date.today())
    row = call(client, "records", dict(record_date=day, dish_id=2, portion=200), h)
    assert row["estimated_kcal"] == 372.0 and row["protein_g"] == 30.0
    assert row["fat_g"] == 23.0 and row["carbs_g"] == 9.0 and row["source"]
    assert call(client, "records/summary?day=" + day, h=h)["estimated_kcal"] == 372.0


def test_legacy_dish_record_nutrition_backfilled(client):
    h = signup(client)
    day = str(date.today())
    row = call(client, "records", dict(record_date=day, dish_id=157, portion=100), h)
    with Session.begin() as db:
        record = db.get(Record, row["id"])
        details = dict(record.details)
        for key in ("estimated_kcal", "protein_g", "fat_g", "carbs_g", "source"):
            details[key] = None
        record.details = details
    init()
    fixed = call(client, "records?day=" + day, h=h)[0]
    assert fixed["estimated_kcal"] == 135.0 and fixed["protein_g"] == 5.5
    assert fixed["fat_g"] == 4.0 and fixed["carbs_g"] == 19.0 and fixed["source"]
    assert call(client, "records/summary?day=" + day, h=h)["estimated_kcal"] == 135.0


def test_ocr_image(client, a):
    from PIL import Image, ImageDraw, ImageFont
    from io import BytesIO

    im = Image.new("RGB", (600, 130), "white")
    ImageDraw.Draw(im).text(
        (24, 25),
        "宫保鸡丁  26元",
        fill="black",
        font=ImageFont.truetype("msyh.ttc", 55),
    )
    buf = BytesIO()
    im.save(buf, "PNG")
    out = client.post(
        "/api/v1/ocr/menu", headers=a, files={"file": ("menu.png", buf.getvalue())}
    ).json()["data"]
    print("OCR:", out["lines"])
    assert "宫保鸡丁" in "".join(x["text"] for x in out["lines"])


def test_password_recovery(client):
    username = secrets.token_hex(5)
    body = dict(
        username=username,
        password="12345678",
        question="我最喜欢的菜",
        answer="  宫保鸡丁 ",
    )
    call(
        client,
        "auth/register",
        dict(username=username, password="12345678", question="只有问题"),
        status=400,
    )
    account = call(client, "auth/register", body)
    old = {"Authorization": "Bearer " + account["token"]}
    assert (
        call(
            client,
            "auth/recover/question",
            dict(username=username),
        )["question"]
        == "我最喜欢的菜"
    )
    call(
        client,
        "auth/recover/reset",
        dict(
            username=username, answer="错答案", password="87654321", confirm="87654321"
        ),
        status=400,
    )
    call(client, "favorites", h=old)
    out = call(
        client,
        "auth/recover/reset",
        dict(
            username=username,
            answer="宫保鸡丁",
            password="87654321",
            confirm="87654321",
        ),
    )
    assert "密码已重置" in out["message"]
    call(client, "favorites", h=old, status=401)
    call(client, "auth/login", body, status=401)
    assert call(client, "auth/login", dict(username=username, password="87654321"))[
        "token"
    ]
    legacy = signup(client)
    call(client, "auth/recover/question", dict(username=username), status=200)
    no_question = dict(
        username=secrets.token_hex(5),
        password="12345678",
        question="测试密保问题",
        answer="测试答案",
    )
    account = call(client, "auth/register", no_question)
    from backend.store import Session, Recovery

    with Session.begin() as db:
        db.delete(db.get(Recovery, account["id"]))
    assert call(
        client,
        "auth/login",
        dict(username=no_question["username"], password="12345678"),
    )["token"]
    call(
        client,
        "auth/recover/question",
        dict(username=no_question["username"]),
        status=404,
    )


def test_room_more_plans_are_personal(client):
    owner, guest = signup(client), signup(client)
    path, s = room(client, owner, guest)
    assert s["candidates"] and not s["plans"]
    dish_id = s["candidates"][0]["id"]
    s = call(
        client,
        path + "feedback",
        dict(plan_version=s["plan_version"], dish_id=dish_id, type="like"),
        guest,
        "PUT",
    )
    s = call(client, path + "vote-rounds", dict(plan_version=s["plan_version"]), owner)
    assert s["phase"] == "投票中" and s["plans"]
    version = s["plan_version"]
    feedback = dict(s["feedback"])
    keys = lambda plans: {tuple(sorted(d["id"] for d in p["items"])) for p in plans}
    base = keys(s["plans"])
    first = call(client, "rooms/%d/plans/more" % s["id"], dict(seen=[]), guest)
    assert first["plans"] and not (keys(first["plans"]) & base)
    seen = [[d["id"] for d in p["items"]] for p in first["plans"]]
    second = call(client, "rooms/%d/plans/more" % s["id"], dict(seen=seen), guest)
    assert second["plans"] and not (keys(second["plans"]) & base)
    assert not (keys(second["plans"]) & keys(first["plans"]))
    after = call(client, path + "snapshot", h=owner)
    assert after["plan_version"] == version and after["feedback"] == feedback
    assert keys(after["plans"]) == base
    assert after["plans"] == s["plans"]
    other = call(client, "rooms/%d/plans/more" % s["id"], dict(seen=[]), owner)
    assert keys(other["plans"]) == keys(first["plans"])


# 个人餐单与账号相关的回归测试。
import secrets
from datetime import date
import pytest
from fastapi.testclient import TestClient
from backend.main import app
from backend.store import Session, Record, PersonalMeal
from sqlalchemy import select


@pytest.fixture(scope="module")
def pm_client():
    with TestClient(app) as client:
        yield client


def pm_req(pm_client, path, h, body=None, method=None, status=200):
    r = pm_client.request(
        method or ("POST" if body is not None else "GET"),
        "/api/v1/" + path,
        headers=h,
        json=body,
    )
    assert r.status_code == status, r.text
    return r.json().get("data")


def pm_account(pm_client):
    r = pm_req(
        pm_client,
        "auth/register",
        {},
        dict(
            username=secrets.token_hex(8),
            password="test12345",
            question="我最喜欢什么",
            answer="中文答案",
        ),
    )
    return {"Authorization": "Bearer " + r["token"]}


def pm_selection(pm_client, h):
    plan = pm_req(pm_client, "meal-plans", h, dict(budget=200, count=2, people=1))[
        "plans"
    ][0]
    return dict(
        entries=[dict(dish_id=d["id"], quantity=1) for d in plan["items"]],
        budget=200,
        people=1,
        request_id=secrets.token_hex(12),
    )


def test_save_is_not_intake_and_retry_is_stable(pm_client):
    h = pm_account(pm_client)
    b = pm_selection(pm_client, h)
    first = pm_req(pm_client, "personal-meals", h, b)
    assert pm_req(pm_client, "records", h) == []
    assert pm_req(pm_client, "personal-meals", h, b)["id"] == first["id"]
    assert len(pm_req(pm_client, "personal-meals", h)) == 1
    assert (
        pm_req(pm_client, "personal-meals/" + str(first["id"]), h)["entries"]
        == first["entries"]
    )


def test_consume_atomic_and_idempotent_even_after_record_deleted(pm_client):
    h = pm_account(pm_client)
    r = pm_req(pm_client, "personal-meals", h, pm_selection(pm_client, h))
    ids = [e["dish_id"] for e in r["entries"]]
    path = f"personal-meals/{r['id']}/consume"
    pm_req(
        pm_client,
        path,
        h,
        dict(
            record_date=date.today().isoformat(),
            entries=[dict(dish_id=ids[0], grams=100), dict(dish_id=999999, grams=100)],
        ),
        status=400,
    )
    assert pm_req(pm_client, "records", h) == []
    body = dict(
        record_date=date.today().isoformat(),
        entries=[dict(dish_id=i, grams=150) for i in ids],
    )
    saved = pm_req(pm_client, path, h, body)
    assert len(saved["records"]) == 2
    assert len(pm_req(pm_client, "records", h)) == 2
    assert pm_req(pm_client, path, h, body)["records"] == []
    rid = saved["records"][0]["id"]
    pm_req(pm_client, f"records/{rid}", h, method="DELETE")
    assert pm_req(pm_client, path, h, body)["records"] == []
    assert len(pm_req(pm_client, "records", h)) == 1
    pm_req(pm_client, f"personal-meals/{r['id']}", h, method="DELETE")
    assert len(pm_req(pm_client, "records", h)) == 1


def test_batch_rolls_back_if_later_dish_disappears(pm_client):
    from backend.store import Dish

    h = pm_account(pm_client)
    r = pm_req(pm_client, "personal-meals", h, pm_selection(pm_client, h))
    ids = [e["dish_id"] for e in r["entries"]]
    with Session() as db:
        original = db.get(Dish, ids[1])
        original_values = {
            x.name: getattr(original, x.name) for x in Dish.__table__.columns
        }
        db.delete(original)
        db.commit()
    try:
        pm_req(
            pm_client,
            f"personal-meals/{r['id']}/consume",
            h,
            dict(
                record_date=date.today().isoformat(),
                entries=[dict(dish_id=i, grams=100) for i in ids],
            ),
            status=400,
        )
        assert pm_req(pm_client, "records", h) == []
    finally:
        with Session() as db:
            db.add(Dish(**original_values))
            db.commit()


def test_ownership_budget_quantity_and_duplicate_validation(pm_client):
    h = pm_account(pm_client)
    other = pm_account(pm_client)
    b = pm_selection(pm_client, h)
    r = pm_req(pm_client, "personal-meals", h, b)
    path = f"personal-meals/{r['id']}"
    pm_req(pm_client, path, other, status=404)
    pm_req(pm_client, path, other, method="DELETE", status=404)
    pm_req(
        pm_client,
        path + "/consume",
        other,
        dict(
            record_date=date.today().isoformat(),
            entries=[dict(dish_id=b["entries"][0]["dish_id"], grams=100)],
        ),
        status=404,
    )
    pm_req(
        pm_client,
        "personal-meals",
        h,
        b | dict(request_id="new1", budget=0.01),
        status=400,
    )
    pm_req(
        pm_client,
        "personal-meals",
        h,
        b | dict(request_id="new2", entries=[b["entries"][0]] * 2),
        status=400,
    )
    pm_req(
        pm_client,
        "personal-meals",
        h,
        b
        | dict(
            request_id="new3",
            entries=[dict(dish_id=b["entries"][0]["dish_id"], quantity=21)],
        ),
        status=422,
    )
    assert len(pm_req(pm_client, "personal-meals", h)) == 1


def test_current_restrictions_checked_and_locks_preserved(pm_client):
    h = pm_account(pm_client)
    b = pm_selection(pm_client, h)
    b["entries"][0].update(locked=True, quantity=2)
    refilled = pm_req(
        pm_client,
        "personal-meals/refill",
        h,
        {k: v for k, v in b.items() if k != "request_id"} | dict(count=3),
    )
    locked = next(
        (e for e in refilled["entries"] if e["dish_id"] == b["entries"][0]["dish_id"])
    )
    assert locked["locked"] and locked["quantity"] == 2
    dishes = pm_req(pm_client, "dishes", h)
    dish = next((d for d in dishes if d["id"] == locked["dish_id"]))
    pm_req(
        pm_client,
        "users/me/restrictions?ingredient=" + dish["ingredients"][0],
        h,
        {},
        method="POST",
    )
    pm_req(pm_client, "personal-meals", h, b, status=400)


def test_partial_actual_intake_keeps_unselected_pending(pm_client):
    h = pm_account(pm_client)
    r = pm_req(pm_client, "personal-meals", h, pm_selection(pm_client, h))
    ids = [e["dish_id"] for e in r["entries"]]
    saved = pm_req(
        pm_client,
        f"personal-meals/{r['id']}/consume",
        h,
        dict(
            record_date=date.today().isoformat(),
            entries=[dict(dish_id=ids[0], grams=75)],
        ),
    )
    assert len(saved["meal"]["consumed"]) == 1
    rec = pm_req(pm_client, "records", h)[0]
    assert rec["portion"] == 75
    assert rec["estimated_kcal"] is not None


def test_chinese_recovery_required_and_duplicate_named(pm_client):
    username = secrets.token_hex(8)
    b = dict(
        username=username,
        password="test12345",
        confirm="test12345",
        question="我的家乡",
        answer="上海",
    )
    pm_req(pm_client, "auth/register", {}, b | dict(answer="  "), status=400)
    pm_req(pm_client, "auth/register", {}, b)
    r = pm_client.post("/api/v1/auth/register", json=b)
    assert r.status_code == 409 and "用户名" in r.json()["message"]
    pm_req(
        pm_client,
        "auth/recover/reset",
        {},
        dict(
            username=username,
            answer="上海",
            password="newpass123",
            confirm="newpass123",
        ),
    )
