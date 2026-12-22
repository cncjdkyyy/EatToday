from copy import deepcopy
import secrets, asyncio, time
from collections import defaultdict, Counter
from fastapi import WebSocket, WebSocketDisconnect, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from .main import api, DB, Me, identity, ok
from .store import Room, Session, User, menu
from .rules import money, generate, check, eligible, candidates, minimum_cost

connections = defaultdict(dict)
CANDIDATE_LIMIT = 48


class Create(BaseModel):
    balanced: bool = True
    name: str = Field("一起吃饭", min_length=1, max_length=64)
    budget: float
    max_members: int = Field(8, ge=1, le=8)
    count: int = Field(4, ge=1, le=8)


class Join(BaseModel):
    invite_code: str


class MorePlans(BaseModel):
    seen: list[list[int]] = Field(default_factory=list, max_length=100)


class Action(BaseModel):
    balanced: bool | None = None
    ready: bool | None = None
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
    from .experience import clock
    check(r.state.get("expires_at",clock()+1)>clock(),"房间已过期，统计将在清理后保留",410)
    return r


def snapshot(r, uid):
    s = deepcopy(r.state)
    from .experience import defaults
    defaults(s)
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
           if uid in state["members"] and state["phase"] != "已保存" and not state.get("closed_at") and not state.get("deleted_at")]
    for r in db.scalars(select(Room).where(Room.id.in_(ids)).order_by(Room.id).with_for_update()):
        if r.state["phase"] == "已保存":
            continue
        s = deepcopy(r.state)
        m = s["members"][uid]
        # 旧版只存并集，无法区分重叠项，保留已提交的限制以供本人核对。
        extra = m.setdefault("extra_avoid", m["avoid"] if m["submitted"] else [])
        m["avoid"] = sorted(set(extra + user.restrictions))
        if s["phase"] != "已创建":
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


def explain_shortage(s, dishes, p, required):
    count = s["count"]
    minimum = minimum_cost(dishes, p, count, required)
    if minimum is None:
        if any(d["id"] in required and not eligible(d, p["avoid"]) for d in dishes):
            return "必选菜与忌口冲突或食材不明，请改选其他菜。", None
        if len(required) > count:
            return "必选菜多于套餐菜品数，请撤销部分必选或增加菜品数。", None
        if p["composition"] and minimum_cost(dishes, dict(p, composition=False), count, required) is not None:
            return "当前菜品无法满足荤素或汤羹数量要求。可改用自由搭配，仍会遵守忌口和预算。", None
        available = sum(eligible(d, p["avoid"]) for d in dishes)
        return f"按当前条件只有 {available} 道可用菜，无法凑齐 {count} 道。请减少菜品数或扩大可选范围。", None
    gap = minimum - p["budget"]
    if gap <= 0:
        return "当前候选不足，请扩大范围或重新核对反馈。", None
    msg = f"{count} 道菜最低需 ￥{minimum/100:.2f}，比当前上限多 ￥{gap/100:.2f}。"
    n = len(s["members"])
    if any(m.get("cap") and m["cap"] * n < minimum for m in s["members"].values()):
        each = (minimum + n - 1) // n
        return msg + f"仅提高整桌预算仍不够。可减少菜品数，或协商人均上限至少 ￥{each/100:.2f}。", None
    return msg + "可减少菜品数或调整整桌预算。", minimum


def room_plans(s, db, exclude=()):
    p = constraints(s)
    p["feedback"] = feedback_bias(s)
    p["composition"] = s.get("balanced", True)
    opposed = opposed_ids(s)
    conflicts = [d["name"] for d in s.get("candidates", [])
                 if d["id"] in s["required"] and d["id"] in opposed]
    check(not conflicts, "必选菜被反对：" + "、".join(conflicts) + "。请撤销必选或由本人取消反对", 409)
    dishes = [d for d in menu(db) if d["id"] not in opposed]
    allowed = {d["id"] for d in s.get("candidates", [])}
    pool = [d for d in dishes if d["id"] in allowed]
    if set(s["required"]) <= allowed and len(pool) >= s["count"]:
        result = generate(pool, p, s["count"], s["required"], exclude=exclude)
        if result["plans"]:
            return result
    if exclude:
        return generate(dishes, p, s["count"], s["required"], exclude=exclude)
    if len(allowed) >= CANDIDATE_LIMIT and not s.get("expanded"):
        full_cost = minimum_cost(dishes, p, s["count"], s["required"])
        if full_cost is not None and full_cost <= p["budget"]:
            raise HTTPException(400, "本批菜品无法组成套餐，请扩大范围后再收集反馈。")
    message, _ = explain_shortage(s, dishes, p, s["required"])
    raise HTTPException(400, ("排除被反对的菜后，" if opposed else "") + message)


def refresh(s, db, preserve_requests=False, *, approving=False, new_round=False):
    from .experience import invalidate_table
    invalidate_table(s)
    p = dict(constraints(s), composition=s.get("balanced", True))
    dishes = menu(db)
    previous = [] if new_round else s["required"]
    feedback = {} if new_round else s["feedback"]
    limit = None if s.get("expanded") else CANDIDATE_LIMIT

    def available(required):
        return candidates(dishes, p, s["count"], required, limit)

    # Revalidate approved dishes in approval order. A failed new approval must
    # never displace an earlier one or silently succeed.
    options = available(previous)
    if not options and approving:
        raise HTTPException(400, explain_shortage(s, dishes, p, previous)[0])
    required = previous
    if not options and previous:
        required = []
        options = available(required)
        for dish in previous:
            trial = available(required + [dish])
            if trial:
                required.append(dish)
                options = trial
    for item in s["requests"]:
        if item["status"] == "已批准" and item["dish_id"] not in required:
            item.update(status="已失效", reason="已开启下一轮" if new_round else "当前条件已变化")
        if not preserve_requests and item["status"] == "待处理":
            item.update(status="已失效", reason="房间条件或方案已变更")
    # Keep dishes with feedback within the visible pool after reranking.
    preferred = {int(k.split(":")[1]) for k in feedback}
    if limit and preferred - {d["id"] for d in options}:
        all_options = candidates(dishes, p, s["count"], required)
        keep = [d for d in all_options if d["id"] in preferred or d["id"] in required]
        ids = {d["id"] for d in keep}
        if len(keep) > limit:
            # An approval can add a 49th dish when all 48 have feedback.
            s["expanded"] = True
            options = all_options
        else:
            options = (keep + [d for d in options if d["id"] not in ids])[:limit]
    visible = {d["id"] for d in options}
    feedback = {k:v for k,v in feedback.items() if int(k.split(":")[1]) in visible}
    for member_state in s["members"].values():
        member_state["ready"] = False
    message, suggested = ("", None) if options else explain_shortage(s, dishes, p, required)
    s.update(limit=p["budget"], plan_version=s["plan_version"] + 1,
             votes={}, voted_at={}, winners=[], plans=[], truncated=False,
             required=required, candidates=options, feedback=feedback,
             feedback_at={k:v for k,v in s.get("feedback_at", {}).items() if k in feedback},
             phase="反馈中" if options else "收集中",
             message=message, suggested_budget=suggested)


def upgrade_rooms():
    """Only rebuild older feedback rounds. Leave ballots and saved lists intact."""
    with Session.begin() as db:
        for row in db.scalars(select(Room)):
            if row.state["phase"] == "反馈中" and "candidates" not in row.state:
                state = deepcopy(row.state)
                refresh(state, db, preserve_requests=True)
                row.state = state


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
    from .experience import touch
    touch(s)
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
            balanced=b.balanced,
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
    from .experience import touch
    touch(r.state)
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
    from .experience import clock
    check(not s.get("deleted_at") and not s.get("closed_at") and s.get("expires_at",clock()+1)>clock(),"房间已结束、删除或过期",410)
    key = str(u.id)
    if key in s["members"]:
        return ok(snapshot(r, u.id))
    check(len(s["members"]) < s["max_members"], "房间已满")
    check(s["phase"] in ["已创建", "收集中", "反馈中"], "当前阶段不可加入")
    s["members"][key] = member(u)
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
@api.put("/rooms/{i}/ready")
@api.post("/rooms/{i}/expand")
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
    if op not in ("feedback", "conditions", "votes/me", "add-requests", "ready"):
        check(u.id == r.owner_id, "仅房主可操作", 403)
    if op not in ("votes/me", "feedback") and b.snapshot_version is not None:
        check(b.snapshot_version == r.snapshot_version, "快照过期，请刷新", 409)
    if op not in ("", "conditions", "plans/generate"):
        check(b.plan_version == s["plan_version"], "方案已过期", 409)
    phase = s["phase"]
    check(not s.get("closed_at") and not s.get("deleted_at"),"房间已结束或删除",409)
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
            if b.balanced is not None:
                s["balanced"] = b.balanced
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
        if phase == "已保存":
            s["expanded"] = False
        refresh(s, db, new_round=phase == "已保存")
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
            if "candidates" not in s:
                refresh(s, db, preserve_requests=True)
            for member_state in s["members"].values():
                member_state["ready"] = False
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
        if op == "ready":
            check(b.ready is not None)
            s["members"][uid]["ready"] = b.ready
        elif op == "expand":
            s["expanded"] = True
            refresh(s, db, preserve_requests=True)
        elif op == "vote-rounds":
            check(not any(x["status"] == "待处理" for x in s["requests"]),
                  "还有待处理的加菜申请，请先审批", 409)
            result = room_plans(s, db)
            s["plans"] = result["plans"]
            s["truncated"] = result["truncated"]
            s["message"] = result["message"]
            s["plan_version"] += 1
            s.update(phase="投票中", round_id=s["round_id"] + 1, votes={}, voted_at={}, winners=[])
        elif op == "feedback":
            check(
                b.type in ("like", "oppose", "clear")
                and any(d["id"] == b.dish_id for d in s.get("candidates", []))
            )
            key = f"{uid}:{b.dish_id}"
            s["members"][uid]["ready"] = False
            if b.type == "clear":
                s["feedback"].pop(key, None)
                s.setdefault("feedback_at", {}).pop(key, None)
            else:
                s["feedback"][key] = b.type
                s.setdefault("feedback_at", {})[key] = time.time()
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
            if b.type == "revoke":
                dish = item["dish_id"]
                check(item["status"] == "已批准" and dish in s["required"], "该菜品已非必选")
                s["required"].remove(dish)
                for other in s["requests"]:
                    if other["dish_id"] == dish and other["status"] == "已批准":
                        other.update(status="已撤销", reason="房主取消必选")
                refresh(s, db, preserve_requests=True)
                return await commit(db, r, u, s)
            check(item["status"] == "待处理" and b.type in ("approve", "reject"))
            if b.type == "approve":
                if item["dish_id"] not in s["required"]:
                    s["required"].append(item["dish_id"])
                item.update(status="已批准", reason=b.reason)
                refresh(s, db, preserve_requests=True, approving=True)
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
            try:
                await asyncio.wait_for(ws.receive_text(), 15)
            except asyncio.TimeoutError:
                pass
            with Session() as db:
                identity(db, token)
    except (HTTPException, asyncio.TimeoutError):
        await ws.close(1008)
    except WebSocketDisconnect:
        pass
    finally:
        if ws in connections.get(i, {}):
            connections[i].pop(ws)
            await notify(i, 0, "member.offline")
