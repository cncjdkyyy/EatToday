from copy import deepcopy
from datetime import date
import pytest
from fastapi.testclient import TestClient
from tests.test_api import call, signup
from backend.main import app
from backend import nutrition
from backend.store import Session, Room


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


def body(**overrides):
    return dict(
        sex="male",
        age=25,
        weight_kg=70,
        height_cm=175,
        activity="light",
        general_adult=True,
        **overrides,
    )


def test_references_are_sourced_and_not_universal_requirements():
    r = nutrition.reference()
    assert r["energy_kcal"] == 2000 and not r["personalized"] and not r["custom"]
    assert r["fat_ratio"] == [0.2, 0.3] and r["carb_ratio"] == [0.5, 0.65]
    assert r["protein_g_range"] == [50, 75] and len(r["sources"]) >= 4
    assert nutrition.reference(2400)["protein_g_range"] == [60, 90]


def test_verified_fao_formula_and_goal_adjustments():
    r = nutrition.reference(body=body())
    assert r["energy_kcal"] == 2710
    assert r["estimate"]["basal_kcal"] == 1746 and r["personalized"]
    female = body()
    female.update(sex="female", weight_kg=60)
    assert nutrition.reference(body=female)["energy_kcal"] == 2130
    assert nutrition.reference(body=body(), goal="loss")["energy_kcal"] < 2710
    assert nutrition.reference(body=body(), goal="gain")["energy_kcal"] > 2710
    age30 = body()
    age30["age"] = 30
    assert nutrition.reference(body=age30)["energy_kcal"] == 2600


def test_custom_override_and_ineligible_profiles():
    r = nutrition.reference(1900, body(), "loss")
    assert r["energy_kcal"] == 1900 and r["custom"] and not r["personalized"]
    for key, value in [
        ("age", 17),
        ("age", 65),
        ("general_adult", False),
        ("sex", "unspecified"),
        ("height_cm", None),
    ]:
        b = body()
        b[key] = value
        assert not nutrition.personal_estimate(b)["available"]
    b = body()
    b["weight_kg"] = 45
    assert nutrition.reference(body=b, goal="loss")["estimate"]["adjustment_kcal"] == 0


def test_partial_macros_are_not_treated_as_zero_or_complete():
    row = dict(
        record_date="2026-12-19",
        dish_name="部分数据",
        category="饭类",
        portion=100,
        kcal=200,
        protein_g=None,
        fat_g=4,
        carbs_g=30,
    )
    r = nutrition.analyze([row])
    assert (
        r["estimated_count"] == 1
        and r["complete_count"] == 0
        and r["missing"] == ["部分数据"]
    )
    assert (
        r["nutrient_counts"]["protein_g"] == 0
        and r["ratios"]["protein"] is None
        and not nutrition.advice(r)
    )


def test_one_meal_does_not_diagnose_daily_under_or_overeating():
    row = dict(
        record_date="2026-12-19",
        dish_name="米饭",
        category="主食",
        portion=100,
        kcal=116,
        protein_g=2.6,
        fat_g=0.3,
        carbs_g=25.9,
    )
    r = nutrition.analyze([row])
    assert all(x["level"] == "neutral" for x in r["findings"])
    assert r["ratios"]["protein"] == pytest.approx(2.6 * 4 / 116, abs=0.0001)
    assert not any(
        "吃得有点少" in x or "还差" in x or "挺均衡" in x for x in r["suggestions"]
    )


def test_profile_roundtrip_plan_persistence_and_privacy(c):
    a, b = signup(c), signup(c)
    call(c, "users/me/body", body(), a, "PUT")
    assert call(c, "users/me/profile", h=a)["body"]["weight_kg"] == 70
    call(c, "users/me/body", dict(body(), age=0), a, "PUT", 422)
    call(c, "users/me/body", dict(body(), sex="other"), a, "PUT", 422)
    day = date.today().isoformat()
    automatic = call(c, "records/analysis?day=" + day, h=a)
    assert automatic["reference"]["energy_kcal"] == 2710
    plan = call(c, "users/me/health-plan", dict(goal="loss", mode="auto"), a, "PUT")
    assert plan["energy_kcal"] < 2710
    custom = call(
        c,
        "users/me/health-plan",
        dict(goal="gain", mode="custom", target=2300),
        a,
        "PUT",
    )
    assert custom["energy_kcal"] == 2300
    assert call(c, "records/summary?day=" + day, h=a)["target"] == 2300
    assert call(c, "records/analysis?day=" + day, h=a)["reference"]["goal"] == "gain"
    call(c, "users/me/health-plan", dict(goal="loss", mode="custom"), a, "PUT", 400)
    r = call(c, "rooms", dict(budget=100), a)
    r = call(c, "rooms/join", dict(invite_code=r["invite_code"]), b)
    assert "body" not in str(r) and "weight_kg" not in str(r)
    assert call(c, "users/me/profile", h=b)["body"] == {}


def test_member_leave_and_owner_atomic_handover(c):
    a, b = signup(c), signup(c)
    r = call(c, "rooms", dict(budget=100), a)
    r = call(c, "rooms/join", dict(invite_code=r["invite_code"]), b)
    uid = call(c, "users/me/profile", h=b)["id"]
    id = r["id"]
    call(
        c,
        f"rooms/{id}/manage",
        dict(snapshot_version=r["snapshot_version"], type="leave"),
        a,
        status=400,
    )
    call(
        c,
        f"rooms/{id}/manage",
        dict(snapshot_version=r["snapshot_version"], type="leave", member_id=uid),
        a,
    )
    r = call(c, f"rooms/{id}/snapshot", h=b)
    assert r["owner_id"] == uid and len(r["members"]) == 1
    call(c, f"rooms/{id}/snapshot", h=a, status=403)
    call(
        c,
        f"rooms/{id}/manage",
        dict(snapshot_version=r["snapshot_version"], type="leave"),
        b,
    )
    assert all(x["id"] != id for x in call(c, "rooms", h=b))
    with Session() as db:
        state = db.get(Room, id).state
        assert (
            state["closed_at"]
            and not state["members"]
            and len(state["participants"]) == 2
        )


def test_leave_preserves_finalized_menu_and_withdraws_pending(c):
    a, b = signup(c), signup(c)
    r = call(c, "rooms", dict(budget=100), a)
    r = call(c, "rooms/join", dict(invite_code=r["invite_code"]), b)
    from tests.test_experience import action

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
    uid = next(x for x in r["members"] if x != str(r["owner_id"]))
    r = action(c, r, a, "add", dish_id=61, assigned_to=uid)
    r = action(c, r, a, "save")
    saved = deepcopy(r["history"])
    call(
        c,
        f"rooms/{r['id']}/manage",
        dict(snapshot_version=r["snapshot_version"], type="leave"),
        b,
    )
    final = call(c, f"rooms/{r['id']}/snapshot", h=a)
    assert final["history"] == saved and final["table"]["items"] == r["table"]["items"]


def test_registration_recovery_is_required_and_blank_rejected(c):
    import secrets

    for fields in [
        {},
        {"question": "问题"},
        {"answer": "答案"},
        {"question": "  ", "answer": "  "},
    ]:
        call(
            c,
            "auth/register",
            dict(username=secrets.token_hex(6), password="12345678", **fields),
            status=400,
        )
    registered = call(
        c,
        "auth/register",
        dict(
            username=secrets.token_hex(6),
            password="12345678",
            question="测试问题",
            answer="测试答案",
        ),
    )
    h = {"Authorization": "Bearer " + registered["token"]}
    assert call(c, "users/me/profile", h=h)["recovery_set"]


def test_owner_can_leave_ended_room_without_handover(c):
    a, b = signup(c), signup(c)
    r = call(c, "rooms", dict(budget=100), a)
    r = call(c, "rooms/join", dict(invite_code=r["invite_code"]), b)
    r = call(
        c,
        f"rooms/{r['id']}/manage",
        dict(snapshot_version=r["snapshot_version"], type="close"),
        a,
    )
    r = call(c, f"rooms/{r['id']}/snapshot", h=a)
    out = call(
        c,
        f"rooms/{r['id']}/manage",
        dict(snapshot_version=r["snapshot_version"], type="leave"),
        a,
    )
    assert out["left"]
    remaining = call(c, f"rooms/{r['id']}/snapshot", h=b)
    assert remaining["closed_at"] and str(a["Authorization"].split()[-1]) not in str(
        remaining["members"]
    )
