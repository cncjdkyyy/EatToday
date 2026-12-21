from copy import deepcopy
import secrets, asyncio, time
from collections import defaultdict, Counter
from fastapi import WebSocket, WebSocketDisconnect, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from .main import api, DB, Me, identity, ok
from .store import Room, Session, User, menu
from .rules import money, generate, check, eligible, candidates

connections = defaultdict(dict)
CANDIDATE_LIMIT = 48


class Create(BaseModel):
    name: str = Field("一起吃饭", min_length=1, max_length=64)
    budget: float
    max_members: int = Field(8, ge=1, le=8)
    count: int = Field(4, ge=1, le=8)


class Join(BaseModel):
    invite_code: str


class MorePlans(BaseModel):
    seen: list[list[int]] = Field(default_factory=list, max_length=100)


class Action(BaseModel):
    snapshot_version: int | None = None
    plan_version: int | None = None
    taste: list[str] = []
    avoid: list[str] = []
    per_person_budget: float | None = None
    budget: float | None = None
    max_members: int | None = Field(None, ge=1, le=8)
    count: int | None = Field(None, ge=1, le=8)
    dish_id: int | None = None
    plan_id: int | None = None
    round_id: int | None = None
    type: str = ""
    reason: str = ""


def member(u):
    return dict(
        name=u.preferences.get("nickname") or u.username,
        avoid=u.restrictions,
        extra_avoid=[],
        taste=u.preferences.get("taste", []),
        cap=None,
        submitted=False,
    )


def access(db, i, uid, lock=False):
    stmt = select(Room).filter_by(id=i)
    r = db.scalar(stmt.with_for_update() if lock else stmt)
    check(r and str(uid) in r.state["members"], "无房间权限", 403)
    return r


def snapshot(r, uid):
    s = deepcopy(r.state)
    for k, m in s["members"].items():
        m["online"] = int(k) in connections.get(r.id, {}).values()
        if k != str(uid):
            for field in ("avoid", "taste", "cap", "extra_avoid"):
                m.pop(field, None)
    return dict(
        s,
        id=r.id,
        owner_id=r.owner_id,
        invite_code=r.invite_code,
        snapshot_version=r.snapshot_version,
    )


def update_restrictions(db, user):
    """Rebuild active snapshots in the same transaction as the personal change."""
    changed = []
    uid = str(user.id)
    ids = [i for i, state in db.execute(select(Room.id, Room.state))
           if uid in state["members"] and state["phase"] != "已保存"]
    for r in db.scalars(select(Room).where(Room.id.in_(ids)).order_by(Room.id).with_for_update()):
        if r.state["phase"] == "已保存":
            continue
        s = deepcopy(r.state)
        m = s["members"][uid]
        # 旧版只存并集，无法区分重叠项，保留已提交的限制以供本人核对。
        extra = m.setdefault("extra_avoid", m["avoid"] if m["submitted"] else [])
        m["avoid"] = sorted(set(extra + user.restrictions))
        if s["phase"] != "已创建":
            s["required"] = []
            refresh(s, db)
        r.state = s
        changed.append(r)
    return changed


def latest_limits(db, s):
    ids = [int(uid) for uid in s["members"]]
    return dict(db.execute(select(User.id, User.restrictions).where(User.id.in_(ids))
                           .order_by(User.id).with_for_update()).all())


def constraints(s):
    members = list(s["members"].values())
    cap = min([s["budget"]] + [len(members) * m["cap"] for m in members if m["cap"]])
    return dict(
        budget=cap,
        avoid=sum([m["avoid"] for m in members], []),
        member_preferences=[dict(taste=m["taste"]) for m in members],
    )


def feedback_bias(s):
    """Net like/oppose support for each dish, normalized by room size."""
    total = Counter()
    for key, value in s.get("feedback", {}).items():
        uid, _, dish = key.partition(":")
        if uid in s["members"] and value in ("like", "oppose") and dish.isdigit():
            total[int(dish)] += 1 if value == "like" else -1
    size = max(1, len(s["members"]))
    return {dish: score / size for dish, score in total.items() if score}


def opposed_ids(s):
    out = set()
    for key, value in s.get("feedback", {}).items():
        uid, _, dish = key.partition(":")
        if uid in s["members"] and value == "oppose" and dish.isdigit():
            out.add(int(dish))
    return out


def room_plans(s, db, exclude=()):
    p = constraints(s)
    p["feedback"] = feedback_bias(s)
    p["composition"] = True
    opposed = opposed_ids(s)
    check(not (set(s["required"]) & opposed), "被反对的菜品不能进入方案，请调整反馈或加菜申请")
    dishes = [d for d in menu(db) if d["id"] not in opposed]
    allowed = {d["id"] for d in s.get("candidates", [])}
    pool = [d for d in dishes if d["id"] in allowed]
    if set(s["required"]) <= allowed and len(pool) >= s["count"]:
        result = generate(pool, p, s["count"], s["required"], exclude=exclude)
        if result["plans"]:
            return result
    return generate(dishes, p, s["count"], s["required"], exclude=exclude)


def refresh(s, db, preserve_requests=False):
    p = constraints(s)
    s.update(
        limit=p["budget"],
        plan_version=s["plan_version"] + 1,
        votes={},
        feedback={},
        feedback_at={},
        voted_at={},
        winners=[],
        phase="收集中",
        plans=[],
        truncated=False,
    )
    if not preserve_requests:
        for item in s["requests"]:
            if item["status"] == "待处理":
                item.update(status="已失效", reason="房间条件或方案已变更")
    s["candidates"] = candidates(
        menu(db), dict(p, composition=True), s["count"], s["required"], CANDIDATE_LIMIT
    )
    s["message"] = "" if s["candidates"] else "当前条件下可选菜品不足，或不满足荤素/汤搭配，请调整预算、忌口或菜品数"
    if s["candidates"]:
        s["phase"] = "反馈中"


async def notify(i, version, event="room.changed"):
    async def send(ws):
        try:
            await asyncio.wait_for(
                ws.send_json(dict(event=event, room_id=i, snapshot_version=version)), 1
            )
        except Exception:
            connections[i].pop(ws, None)

    await asyncio.gather(*(send(ws) for ws in list(connections.get(i, {}))))


async def commit(db, r, u, s):
    r.state = s
    db.commit()
    await notify(r.id, r.snapshot_version)
    return ok(snapshot(r, u.id))


@api.post("/rooms")
def create(b: Create, u=Me, db=DB):
    cost = money(b.budget)
    r = Room(
        owner_id=u.id,
        invite_code=secrets.token_hex(3).upper(),
        state=dict(
            name=b.name,
            budget=cost,
            limit=cost,
            max_members=b.max_members,
            count=b.count,
            members={str(u.id): member(u)},
            candidates=[],
            plans=[],
            plan_version=0,
            round_id=0,
            votes={},
            feedback={},
            feedback_at={},
            voted_at={},
            history=[],
            required=[],
            requests=[],
            winners=[],
            message="",
            truncated=False,
            phase="已创建",
        ),
    )
    db.add(r)
    db.commit()
    return ok(snapshot(r, u.id))


@api.post("/rooms/join")
async def join(b: Join, u=Me, db=DB):
    r = db.scalar(
        select(Room)
        .filter_by(invite_code=b.invite_code.strip().upper())
        .with_for_update()
    )
    check(r, "邀请码无效", 404)
    s = deepcopy(r.state)
    key = str(u.id)
    if key in s["members"]:
        return ok(snapshot(r, u.id))
    check(len(s["members"]) < s["max_members"], "房间已满")
    check(s["phase"] in ["已创建", "收集中", "反馈中"], "当前阶段不可加入")
    s["members"][key] = member(u)
    s["required"] = []
    refresh(s, db)
    return await commit(db, r, u, s)


@api.get("/rooms/{i}/snapshot")
def read(i: int, u=Me, db=DB):
    return ok(snapshot(access(db, i, u.id), u.id))


@api.post("/rooms/{i}/plans/more")
def more_plans(i: int, b: MorePlans, u=Me, db=DB):
    """Return extra candidate plans for the requesting member only; room state is untouched."""
    r = access(db, i, u.id)
    s = r.state
    seen = {tuple(sorted(d["id"] for d in plan_["items"])) for plan_ in s.get("plans", [])}
    seen |= {tuple(sorted(group)) for group in b.seen if group}
    result = room_plans(s, db, exclude=seen)
    return ok(
        dict(
            plans=result["plans"],
            truncated=result["truncated"],
            message=result["message"],
            exhausted=not result["plans"] and bool(seen),
        )
    )


@api.patch("/rooms/{i}")
@api.put("/rooms/{i}/conditions")
@api.post("/rooms/{i}/plans/generate")
@api.put("/rooms/{i}/feedback")
@api.post("/rooms/{i}/add-requests")
@api.put("/rooms/{i}/add-requests/{request_id}")
@api.post("/rooms/{i}/vote-rounds")
@api.put("/rooms/{i}/votes/me")
@api.post("/rooms/{i}/vote-rounds/{round_id}/close")
@api.post("/rooms/{i}/confirm")
async def change(
    request: Request,
    i: int,
    b: Action,
    request_id: int | None = None,
    round_id: int | None = None,
    u=Me,
    db=DB,
):
    op = request.url.path.split("/rooms/")[1].partition("/")[2]
    r = access(db, i, u.id, True)
    s = deepcopy(r.state)
    uid = str(u.id)
    if op not in ("feedback", "conditions", "votes/me", "add-requests"):
        check(u.id == r.owner_id, "仅房主可操作", 403)
    if op not in ("votes/me", "feedback") and b.snapshot_version is not None:
        check(b.snapshot_version == r.snapshot_version, "快照过期，请刷新", 409)
    if op not in ("", "conditions", "plans/generate"):
        check(b.plan_version == s["plan_version"], "方案已过期", 409)
    phase = s["phase"]
    check(phase != "已保存" or op == "plans/generate", "清单已保存，请开启下一轮")
    if op in ("", "conditions", "plans/generate"):
        if op == "conditions":
            s["members"][uid].update(
                taste=b.taste,
                extra_avoid=sorted(set(b.avoid)),
                avoid=sorted(set(u.restrictions + b.avoid)),
                cap=money(b.per_person_budget)
                if b.per_person_budget is not None
                else None,
                submitted=True,
            )
        if op == "":
            if b.budget is not None:
                s["budget"] = money(b.budget)
            if b.count:
                s["count"] = b.count
            if b.max_members:
                check(b.max_members >= len(s["members"]))
                s["max_members"] = b.max_members
        if phase == "已保存":
            for member_id, bans in latest_limits(db, s).items():
                m = s["members"][str(member_id)]
                m["avoid"] = sorted(set(bans + m.get("extra_avoid", m["avoid"])))
        s["required"] = []
        refresh(s, db)
    elif op == "votes/me":
        check(
            phase == "投票中"
            and b.round_id == s["round_id"]
            and b.plan_id in [p["id"] for p in s["plans"]],
            "投票轮次或方案无效",
            409,
        )
        s["votes"][uid] = b.plan_id
        s.setdefault("voted_at", {})[uid] = time.time()
    elif op.endswith("/close"):
        check(phase == "投票中" and round_id == s["round_id"], "投票轮次已过期", 409)
        counts = Counter(s["votes"].values())
        if counts:
            s["winners"] = [k for k, v in counts.items() if v == max(counts.values())]
            s["phase"] = "已确认"
        else:
            s["winners"] = []
            s["plans"] = []
            s["phase"] = "反馈中"
    elif op == "confirm":
        check(phase == "已确认" and b.plan_id in s["winners"], "请选择最高票方案")
        p = constraints(s)
        for bans in latest_limits(db, s).values():
            p["avoid"].extend(bans)
        by_id = {d["id"]: d for d in menu(db)}
        chosen = next(x for x in s["plans"] if x["id"] == b.plan_id)
        check(
            chosen["total"] <= p["budget"]
            and all(
                d["id"] in by_id
                and by_id[d["id"]]["price"] == d["price"]
                and eligible(by_id[d["id"]], p["avoid"])
                for d in chosen["items"]
            ),
            "菜品条件已变化，请重新生成",
            409,
        )
        s["history"].append(
            dict(chosen, version=s["plan_version"], round_id=s["round_id"])
        )
        s["phase"] = "已保存"
    else:
        check(phase == "反馈中", "请先生成可用方案")
        if op == "vote-rounds":
            result = room_plans(s, db)
            check(result["plans"], result["message"] or "无可行组合，请调整预算或减少菜品数")
            s["plans"] = result["plans"]
            s["truncated"] = result["truncated"]
            s["message"] = result["message"]
            s["plan_version"] += 1
            s.update(phase="投票中", round_id=s["round_id"] + 1, votes={}, voted_at={}, winners=[])
        elif op == "feedback":
            check(
                b.type in ("like", "oppose")
                and any(d["id"] == b.dish_id for d in s.get("candidates", []))
            )
            s["feedback"][f"{uid}:{b.dish_id}"] = b.type
            s.setdefault("feedback_at", {})[f"{uid}:{b.dish_id}"] = time.time()
        elif op == "add-requests":
            check(b.dish_id in [d["id"] for d in menu(db)])
            if b.dish_id in s["required"] or any(
                x["member"] == uid and x["dish_id"] == b.dish_id
                and x["status"] == "待处理" for x in s["requests"]
            ):
                return ok(snapshot(r, u.id))
            s["requests"].append(
                dict(
                    id=max((x["id"] for x in s["requests"]), default=0) + 1,
                    plan_version=s["plan_version"],
                    dish_id=b.dish_id,
                    member=uid,
                    status="待处理",
                )
            )
        else:
            item = next((x for x in s["requests"] if x["id"] == request_id), None)
            check(item, "加菜申请不存在", 404)
            check(item["status"] == "待处理" and b.type in ("approve", "reject"))
            if b.type == "approve":
                if item["dish_id"] not in s["required"]:
                    s["required"].append(item["dish_id"])
                item.update(status="已批准", reason=b.reason)
                refresh(s, db, preserve_requests=True)
                check(s["candidates"], "加入后超出预算或不满足荤素/汤搭配")
                for other in s["requests"]:
                    if other["dish_id"] == item["dish_id"] and other["status"] == "待处理":
                        other.update(status="已批准", reason="同菜品申请已获批准")
            else:
                item.update(status="已拒绝", reason=b.reason)
    return await commit(db, r, u, s)


@api.websocket("/ws/rooms/{i}")
async def socket(ws: WebSocket, i: int):
    await ws.accept()
    try:
        token = ws.headers.get("authorization") or "Bearer " + await asyncio.wait_for(
            ws.receive_text(), 5
        )
        with Session() as db:
            uid = identity(db, token).id
            v = access(db, i, uid).snapshot_version
        connections[i][ws] = uid
        await notify(i, v, "member.online")
        while True:
            await ws.receive_text()
    except (HTTPException, asyncio.TimeoutError):
        await ws.close(1008)
    except WebSocketDisconnect:
        pass
    finally:
        if ws in connections.get(i, {}):
            connections[i].pop(ws)
            await notify(i, 0, "member.offline")
