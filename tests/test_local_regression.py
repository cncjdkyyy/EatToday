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

def test_pending_blocks_vote(client,a,b):
    path,s,dish=request_one(client,a,b)
    call(client,path+"vote-rounds",dict(plan_version=s["plan_version"]),a,status=409)
    assert call(client,path+"snapshot",h=b)["requests"]==s["requests"]


def test_revoke_and_clear_feedback(client,a,b):
    path,s,dish=request_one(client,a,b)
    v=dict(plan_version=s["plan_version"])
    call(client,path+"feedback",dict(**v,dish_id=dish,type="oppose"),b,"PUT")
    s=call(client,path+"add-requests/1",dict(**v,type="approve"),a,"PUT")
    assert list(s["feedback"].values())==["oppose"]
    v=dict(plan_version=s["plan_version"])
    call(client,path+"vote-rounds",v,a,status=409)
    call(client,path+"add-requests/1",dict(**v,type="revoke"),b,"PUT",403)
    s=call(client,path+"add-requests/1",dict(**v,type="revoke"),a,"PUT")
    assert not s["required"] and s["requests"][0]["status"]=="已撤销"
    s=call(client,path+"feedback",dict(plan_version=s["plan_version"],dish_id=dish,type="clear"),b,"PUT")
    assert not s["feedback"] and not s["feedback_at"]


def test_revalidate_required(client,a,b):
    path,s,dish=request_one(client,a,b)
    ban=s["candidates"][0]["ingredients"][0]
    s=call(client,path+"add-requests/1",dict(plan_version=s["plan_version"],type="approve"),a,"PUT")
    s=call(client,path+"conditions",dict(taste=["偏辣"]),b,"PUT")
    assert s["required"]==[dish]
    s=call(client,path+"conditions",dict(avoid=[ban]),b,"PUT")
    assert not s["required"] and s["requests"][0]["status"]=="已失效"


def test_ready_and_free_mode(client,a,b):
    path,s=room(client,a,b)
    s=call(client,path+"ready",dict(plan_version=s["plan_version"],ready=True),b,"PUT")
    assert sum(bool(m.get("ready")) for m in s["members"].values())==1
    s=call(client,path[:-1],dict(balanced=False,count=3),a,"PATCH")
    assert not s["balanced"] and not any(m.get("ready") for m in s["members"].values())
    meats=[d for d in s["candidates"] if d["category"]=="荤菜"]
    for i,d in enumerate(meats[:2],1):
        v=dict(plan_version=s["plan_version"])
        call(client,path+"add-requests",dict(**v,dish_id=d["id"]),b)
        s=call(client,path+"add-requests/"+str(i),dict(**v,type="approve"),a,"PUT")
    assert len(s["required"])==2
    s=call(client,path+"vote-rounds",dict(plan_version=s["plan_version"]),a)
    assert all(set(s["required"])<={d["id"] for d in p["items"]} for p in s["plans"])


def test_old_feedback_room(client,a,b):
    from backend.store import Session, Room
    from backend.rooms import upgrade_rooms
    path,s=room(client,a,b)
    with Session.begin() as db:
        r=db.get(Room,s["id"])
        r.state={k:v for k,v in r.state.items() if k!="candidates"}
    upgrade_rooms()
    snap=call(client,path+"snapshot",h=b)
    assert snap["candidates"] and snap["invite_code"]==s["invite_code"]
    upgrade_rooms()
    assert snap==call(client,path+"snapshot",h=b)

def test_set_recovery_and_retry_limit(client):
    import secrets
    name=secrets.token_hex(6)
    login=call(client,"auth/register",dict(username=name,password="sample123",question="初始密保问题",answer="初始密保答案"))
    headers={"Authorization":"Bearer "+login["token"]}
    settings=dict(question="最喜欢的菜",answer="番茄炒蛋",password="sample123")
    call(client,"users/me/recovery",dict(settings,password="incorrect"),headers,"PUT",403)
    call(client,"users/me/recovery",settings,headers,"PUT")
    assert call(client,"auth/recover/question",dict(username=name))["question"]==settings["question"]
    for code in [400]*5+[429]:
        call(client,"auth/recover/reset",dict(username=name,answer="错误",password="another123"),status=code)


def test_all_candidates_available_without_expand(client,a,b):
    path,s=room(client,a,b)
    assert len(s["candidates"])>48
    v=dict(plan_version=s["plan_version"])
    dish=s["candidates"][-1]["id"]
    s=call(client,path+"feedback",dict(**v,dish_id=dish,type="like"),b,"PUT")
    call(client,path+"expand",v,a,status=404)
    s=call(client,path+"conditions",dict(taste=[],avoid=[],per_person_budget=None),a,"PUT")
    assert dish in [d["id"] for d in s["candidates"]]
    assert any(k.endswith(f":{dish}") and val=="like" for k,val in s["feedback"].items())

def test_balanced_slots_and_approval(client,a,b):
    path,s=room(client,a,b)
    s=call(client,path[:-1],dict(count=3),a,"PATCH")
    assert {d["category"] for d in s["candidates"]}=={"荤菜","素菜","汤羹"}
    staple=next(d["id"] for d in call(client,"dishes") if d["category"]=="主食")
    v=dict(plan_version=s["plan_version"])
    call(client,path+"add-requests",dict(**v,dish_id=staple),b)
    call(client,path+"add-requests/1",dict(**v,type="approve"),a,"PUT",400)
    s=call(client,path+"snapshot",h=b)
    assert s["requests"][0]["status"]=="待处理" and not s["required"]


def test_legacy_empty_ballot(client,a,b):
    from backend.store import Session, Room
    path,s=room(client,a,b)
    s=call(client,path+"vote-rounds",dict(plan_version=s["plan_version"]),a)
    with Session.begin() as db:
        r=db.get(Room,s["id"])
        r.state={k:v for k,v in r.state.items() if k!="candidates"}
    after=call(client,path+f"vote-rounds/{s['round_id']}/close",dict(plan_version=s["plan_version"]),a)
    assert after["phase"]=="反馈中" and after["candidates"] and not after["plans"]

def test_minimum_cost_with_required_and_limits():
    from itertools import combinations
    from backend.rules import minimum_cost
    dishes = [dict(id=i, category=cat, price=price, ingredients=[ingredient]) for i,(cat,price,ingredient) in enumerate([
        ("荤菜",1200,"鸡"), ("荤菜",900,"虾"), ("素菜",500,"青菜"),
        ("汤羹",700,"蛋"), ("主食",200,"米"), ("素菜",600,"豆腐")])]
    for count in (2,3,4):
        for required in ([], [0], [4], [1]):
            for balanced in (True, False):
                costs = []
                for group in combinations(dishes,count):
                    if not set(required)<={d["id"] for d in group} or any("虾" in d["ingredients"] for d in group):
                        continue
                    cats=[d["category"] for d in group]
                    if balanced and not (1<=cats.count("荤菜")<=count//2 and "素菜" in cats and (count<3 or "汤羹" in cats)):
                        continue
                    costs.append(sum(d["price"] for d in group))
                assert minimum_cost(dishes,dict(avoid=["虾"],composition=balanced),count,required)==min(costs,default=None)


def test_budget_hint_respects_members(client,a,b):
    path,s=room(client,a,b)
    s=call(client,path[:-1],dict(budget=1),a,"PATCH")
    minimum=s["suggested_budget"]
    assert minimum>100 and "最低" in s["message"] and not s["candidates"]
    s=call(client,path[:-1],dict(budget=minimum/100),a,"PATCH")
    assert s["candidates"] and not s["suggested_budget"]
    s=call(client,path+"conditions",dict(per_person_budget=1),b,"PUT")
    assert not s["suggested_budget"] and "人均上限" in s["message"]
