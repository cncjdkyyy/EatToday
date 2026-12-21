import pytest
from backend.rooms import constraints, feedback_bias
from backend.rules import rank, seed, generate
from tests.test_api import client, a, b, call, signup, room


def test_member_average_seven_vs_one():
    members={str(i):dict(avoid=[],taste=["偏辣" if i<7 else "清淡"],cap=None) for i in range(8)}
    rows=rank(seed(), constraints(dict(members=members,budget=20000)))
    spicy=next(d["score"] for d in rows if d["taste"]=="偏辣")
    mild=next(d["score"] for d in rows if d["taste"]=="清淡")
    assert spicy==pytest.approx(.506,abs=.0001)
    assert mild==pytest.approx(.244,abs=.0001)


def test_member_duplicate_tags_and_empty_profile():
    p=constraints(dict(members={"a":dict(avoid=[],taste=["偏辣"]*5,cap=None),"b":dict(avoid=[],taste=[],cap=None)},budget=20000))
    assert next(d["score"] for d in rank(seed(),p) if d["taste"]=="偏辣")==pytest.approx(.375)


def test_plan_formula_matches_design():
    p=dict(budget=20000,taste=["偏辣"])
    rows=generate(seed(),p,4)["plans"]
    for x in rows:
        expected=.35*x["total"]/p["budget"]+.30*sum(d["score"] for d in x["items"])/4+.25*len(x["categories"])/4+.10*sum(bool(d["ingredients"]) for d in x["items"])/4
        assert x["score"]==pytest.approx(expected,abs=.000001)
    assert [x["score"] for x in rows]==sorted([x["score"] for x in rows],reverse=True)


def test_plan_weights_are_configurable(monkeypatch):
    import backend.rules as rules
    monkeypatch.setattr(rules,"plan_weights",(1,0,0,0))
    plans=generate(seed(),dict(budget=10000),2)["plans"]
    assert all(p["score"]==pytest.approx(p["total"]/10000) for p in plans)


def test_weight_configuration_validation(monkeypatch):
    from backend.rules import configured_weights
    for v in ["1,0,0","nan,0,0,1","-.1,.3,.4,.4",".1,.1,.1,.1"]:
        monkeypatch.setenv("TEST_WEIGHTS",v)
        with pytest.raises(ValueError): configured_weights("TEST_WEIGHTS","1,0,0,0")


def test_room_feedback_bias_and_rank():
    s=dict(members={"1":dict(),"2":dict()},feedback={"1:3":"like","2:3":"like","1:4":"oppose"})
    assert feedback_bias(s)=={3:1.0,4:-0.5}
    p=dict(budget=20000,member_preferences=[{},{}])
    rows=rank(seed(),p)
    top,bottom=rows[0],rows[-1]
    boosted=rank(seed(),dict(p,feedback={bottom["id"]:1.0,top["id"]:-1.0}))
    by_id={d["id"]:d for d in boosted}
    assert by_id[bottom["id"]]["score"]>bottom["score"] and "成员喜欢" in by_id[bottom["id"]]["reason"]
    assert by_id[top["id"]]["score"]<top["score"] and "成员反对" in by_id[top["id"]]["reason"]


def request_one(c,a,b):
    path,s=room(c,a,b)
    dish=s["candidates"][0]["id"]
    s=call(c,path+"add-requests",dict(plan_version=s["plan_version"],dish_id=dish),b)
    return path,s,dish


def test_duplicate_request_is_idempotent(client,a,b):
    path,s,dish=request_one(client,a,b)
    version=s["snapshot_version"]
    again=call(client,path+"add-requests",dict(plan_version=s["plan_version"],dish_id=dish),b)
    assert len(again["requests"])==1
    assert again["snapshot_version"]==version


def test_approval_preserves_audit_and_required(client,a,b):
    path,s,dish=request_one(client,a,b)
    original=s["plan_version"]
    s=call(client,path+"add-requests/1",dict(plan_version=original,type="approve"),a,"PUT")
    assert s["requests"][0]["status"]=="已批准"
    assert s["plan_version"]>original
    assert s["phase"]=="反馈中" and not s["plans"]
    assert dish in [d["id"] for d in s["candidates"]]
    assert call(client,path+"snapshot",h=b)["requests"]==s["requests"]
    same=call(client,path+"add-requests",dict(plan_version=s["plan_version"],dish_id=dish),b)
    assert len(same["requests"])==1
    call(client,path+"add-requests/1",dict(plan_version=original,type="approve"),a,"PUT",409)
    voted=call(client,path+"vote-rounds",dict(plan_version=s["plan_version"]),a)
    assert all(dish in [d["id"] for d in p["items"]] for p in voted["plans"])


def test_rejection_refresh_and_monotonic_ids(client,a,b):
    path,s,dish=request_one(client,a,b)
    s=call(client,path+"add-requests/1",dict(plan_version=s["plan_version"],type="reject",reason="本轮不选"),a,"PUT")
    s=call(client,path+"add-requests",dict(plan_version=s["plan_version"],dish_id=dish),b)
    assert [x["id"] for x in s["requests"]]==[1,2]
    s=call(client,path[:-1],dict(budget=180),a,"PATCH")
    assert [x["status"] for x in s["requests"]]==["已拒绝","已失效"]
    assert s["requests"][0]["reason"]=="本轮不选"
    call(client,path+"add-requests/2",dict(plan_version=s["plan_version"],type="approve"),a,"PUT",400)
    s=call(client,path+"add-requests",dict(plan_version=s["plan_version"],dish_id=dish),b)
    assert s["requests"][-1]["id"]==3


def test_failed_approval_is_atomic(client,a,b):
    path,s=room(client,a,b)
    s=call(client,path[:-1],dict(budget=30,count=1),a,"PATCH")
    dish=next(d for d in call(client,"dishes") if d["price"]>3000)
    s=call(client,path+"add-requests",dict(plan_version=s["plan_version"],dish_id=dish["id"]),b)
    before=call(client,path+"snapshot",h=a)
    call(client,path+"add-requests/1",dict(plan_version=s["plan_version"],type="approve"),a,"PUT",400)
    assert call(client,path+"snapshot",h=a)==before


def test_conditions_restore_and_privacy(client,a,b):
    path,s=room(client,a,b)
    s=call(client,path+"conditions",dict(taste=["清淡"],avoid=["花生"],per_person_budget=40),b,"PUT")
    mine=next(m for m in s["members"].values() if m.get("submitted"))
    assert mine["cap"]==4000 and mine["avoid"]==["花生"] and mine["taste"]==["清淡"]
    snap=call(client,path+"snapshot",h=b)
    assert snap["members"]==s["members"]
    other=call(client,path+"snapshot",h=a)
    assert all("cap" not in m and "taste" not in m and "avoid" not in m for m in other["members"].values() if m["name"]==mine["name"])
    assert all(d["ingredients"] and "花生" not in d["ingredients"] for d in s["candidates"])
