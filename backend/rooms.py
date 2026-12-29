"""多人聚餐房间：条件合并、候选反馈、组餐方案、投票确认与 WebSocket 同步。"""

from copy import deepcopy
import secrets, asyncio, time, random
from collections import defaultdict, Counter
from fastapi import WebSocket, WebSocketDisconnect, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from .main import api, DB, Me, identity, ok
from .store import Room, Session, User, menu
from .rules import (
    money,
    generate,
    check,
    eligible,
    candidates,
    minimum_cost,
    plan,
    _within_composition,
    meal_composition,
)

connections = defaultdict(dict)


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

    check(
        r.state.get("expires_at", clock() + 1) > clock(),
        "房间已过期，统计将在清理后保留",
        410,
    )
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
    """在修改个人忌口的同一事务内，重建该用户参与的活跃房间快照。"""
    changed = []
    uid = str(user.id)
    ids = [
        i
        for i, state in db.execute(select(Room.id, Room.state))
        if uid in state["members"]
        and state["phase"] != "已保存"
        and not state.get("closed_at")
        and not state.get("deleted_at")
    ]
    for r in db.scalars(
        select(Room).where(Room.id.in_(ids)).order_by(Room.id).with_for_update()
    ):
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
    return dict(
        db.execute(
            select(User.id, User.restrictions)
            .where(User.id.in_(ids))
            .order_by(User.id)
            .with_for_update()
        ).all()
    )


def constraints(s):
    members = list(s["members"].values())
    cap = min([s["budget"]] + [len(members) * m["cap"] for m in members if m["cap"]])
    return dict(
        budget=cap,
        avoid=sum([m["avoid"] for m in members], []),
        member_preferences=[dict(taste=m["taste"]) for m in members],
    )


def feedback_bias(s):
    """计算每道菜的净支持度（喜欢 +1、反对 -1），并按房间人数归一化。"""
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
        if (
            p["composition"]
            and minimum_cost(dishes, dict(p, composition=False), count, required)
            is not None
        ):
            return (
                "当前菜品无法满足荤素或汤羹数量要求。可改用自由搭配，仍会遵守忌口和预算。",
                None,
            )
        available = sum(eligible(d, p["avoid"]) for d in dishes)
        return (
            f"按当前条件只有 {available} 道可用菜，无法凑齐 {count} 道。请减少菜品数或放宽口味与忌口条件。",
            None,
        )
    gap = minimum - p["budget"]
    if gap <= 0:
        return "当前候选不足，请重新核对条件或反馈。", None
    msg = f"{count} 道菜最低需 ￥{minimum / 100:.2f}，比当前上限多 ￥{gap / 100:.2f}。"
    n = len(s["members"])
    if any(m.get("cap") and m["cap"] * n < minimum for m in s["members"].values()):
        each = (minimum + n - 1) // n
        return (
            msg
            + f"仅提高整桌预算仍不够。可减少菜品数，或协商人均上限至少 ￥{each / 100:.2f}。",
            None,
        )
    return msg + "可减少菜品数或调整整桌预算。", minimum


def room_plans(s, db, exclude=()):
    p = constraints(s)
    for bans in latest_limits(db, s).values():
        p["avoid"].extend(bans)
    p["exploration_seed"] = s.get("choice_seed", 0)
    p["feedback"] = feedback_bias(s)
    p["composition"] = s.get("balanced", True)
    opposed = opposed_ids(s)
    conflicts = [
        d["name"]
        for d in s.get("candidates", [])
        if d["id"] in s["required"] and d["id"] in opposed
    ]
    check(
        not conflicts,
        "必选菜被反对：" + "、".join(conflicts) + "。请撤销必选或由本人取消反对",
        409,
    )
    dishes = [d for d in menu(db) if d["id"] not in opposed]
    allowed = {d["id"] for d in s.get("candidates", [])}
    pool = [d for d in dishes if d["id"] in allowed]
    if set(s["required"]) <= allowed and len(pool) >= s["count"]:
        result = generate(pool, p, s["count"], s["required"], exclude=exclude)
        if result["plans"]:
            return result
    if exclude:
        return generate(dishes, p, s["count"], s["required"], exclude=exclude)
    message, _ = explain_shortage(s, dishes, p, s["required"])
    raise HTTPException(400, ("排除被反对的菜后，" if opposed else "") + message)


def refresh(s, db, preserve_requests=False, *, approving=False, new_round=False):
    from .experience import invalidate_table

    invalidate_table(s)
    p = dict(constraints(s), composition=s.get("balanced", True))
    dishes = menu(db)
    previous = [] if new_round else s["required"]
    feedback = {} if new_round else s["feedback"]

    def available(required):
        return candidates(dishes, p, s["count"], required)

    # 按批准顺序重新校验必选菜：新增的批准如果无法满足，不能让旧的必选菜失效，
    # 也不能静默成功。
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
            item.update(
                status="已失效",
                reason="已开启下一轮" if new_round else "当前条件已变化",
            )
        if not preserve_requests and item["status"] == "待处理":
            item.update(status="已失效", reason="房间条件或方案已变更")
    # 同分菜品轮换顺序，避免每次修改条件后第一页总是同样六道菜；
    # 所有符合条件的菜品仍保留在候选池中。
    s["choice_seed"] = secrets.randbits(48)
    rng = random.Random(s["choice_seed"])
    rng.shuffle(options)
    # 保留得分从高到低的排序，只打乱同分项，避免每次更新条件后第一页都被同几道菜占满。
    tie = {d["id"]: rng.random() for d in options}
    options.sort(key=lambda d: (d["id"] not in required, -d["score"], tie[d["id"]]))
    groups = {}
    for dish in options:
        groups.setdefault(dish["category"], []).append(dish)
    options = [
        bucket[i]
        for i in range(len(options))
        for bucket in groups.values()
        if i < len(bucket)
    ]
    s.pop("quick_preview", None)
    if new_round:
        s["plan_seen"] = []
    visible = {d["id"] for d in options}
    feedback = {k: v for k, v in feedback.items() if int(k.split(":")[1]) in visible}
    for member_state in s["members"].values():
        member_state["ready"] = False
    message, suggested = (
        ("", None) if options else explain_shortage(s, dishes, p, required)
    )
    s.update(
        limit=p["budget"],
        plan_version=s["plan_version"] + 1,
        votes={},
        voted_at={},
        winners=[],
        plans=[],
        truncated=False,
        required=required,
        candidates=options,
        candidate_pool_version=2,
        feedback=feedback,
        feedback_at={
            k: v for k, v in s.get("feedback_at", {}).items() if k in feedback
        },
        phase="反馈中" if options else "收集中",
        message=message,
        suggested_budget=suggested,
    )


def upgrade_rooms():
    """升级旧版候选浏览状态，保留已有投票和已保存清单。"""
    with Session.begin() as db:
        for row in db.scalars(select(Room)):
            if (
                row.state["phase"] == "反馈中"
                and (
                    row.state.get("candidate_pool_version", 0) < 2
                    or "candidates" not in row.state
                )
                and not row.state.get("closed_at")
                and not row.state.get("deleted_at")
            ):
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

    check(
        not s.get("deleted_at")
        and not s.get("closed_at")
        and s.get("expires_at", clock() + 1) > clock(),
        "房间已结束、删除或过期",
        410,
    )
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
    """只为当前请求成员额外生成候选方案，不修改房间共享状态。"""
    r = access(db, i, u.id)
    s = r.state
    seen = {
        tuple(sorted(d["id"] for d in plan_["items"])) for plan_ in s.get("plans", [])
    }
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
    check(not s.get("closed_at") and not s.get("deleted_at"), "房间已结束或删除", 409)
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
        elif op == "vote-rounds":
            check(
                not any(x["status"] == "待处理" for x in s["requests"]),
                "还有待处理的加菜申请，请先审批",
                409,
            )
            result = room_plans(s, db)
            s["plans"] = result["plans"]
            s["truncated"] = result["truncated"]
            s["message"] = result["message"]
            s["plan_version"] += 1
            s.update(
                phase="投票中",
                round_id=s["round_id"] + 1,
                votes={},
                voted_at={},
                winners=[],
            )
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
                x["member"] == uid
                and x["dish_id"] == b.dish_id
                and x["status"] == "待处理"
                for x in s["requests"]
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
                check(
                    item["status"] == "已批准" and dish in s["required"],
                    "该菜品已非必选",
                )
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
                    if (
                        other["dish_id"] == item["dish_id"]
                        and other["status"] == "待处理"
                    ):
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


# ========== 房主快速决定与整桌换一批方案（带房间版本校验的原子操作） ==========


class RoomChoiceAction(BaseModel):
    snapshot_version: int
    plan_version: int
    key: str = Field(min_length=1, max_length=64)


def choice_editable(i, b, u, db):
    r = access(db, i, u.id, True)
    check(r.owner_id == u.id, "仅房主可操作", 403)
    s = deepcopy(r.state)
    check(not s.get("closed_at") and (not s.get("deleted_at")), "房间已结束或删除", 409)
    return (r, s)


def choice_versions(r, s, b):
    check(
        r.snapshot_version == b.snapshot_version
        and s["plan_version"] == b.plan_version,
        "房间已变化，请核对最新条件后重试",
        409,
    )


def choice_ready(s):
    check(
        not any((x["status"] == "待处理" for x in s["requests"])),
        "请先处理加菜申请",
        409,
    )
    check(
        not s.get("table", {}).get("items"),
        "本桌已有手动菜单，请先处理菜单再生成快捷方案",
        409,
    )


@api.post("/rooms/{i}/plans/refresh")
async def refresh_ballot(i: int, b: RoomChoiceAction, u=Me, db=DB):
    r, s = choice_editable(i, b, u, db)
    if s.get("last_ballot_refresh") == b.key:
        return ok(snapshot(r, u.id))
    choice_versions(r, s, b)
    check(s["phase"] in ("投票中", "已确认"), "当前不在方案投票阶段", 409)
    choice_ready(s)
    previous = [sorted((d["id"] for d in p["items"])) for p in s["plans"]]
    seen = s.get("plan_seen", []) + previous
    s["choice_seed"] = secrets.randbits(48)
    result = room_plans(s, db, exclude={tuple(ids) for ids in seen})
    check(result["plans"], "没有更多符合当前条件的新方案，原方案与投票已保留", 409)
    s.update(
        plans=result["plans"],
        truncated=result["truncated"],
        message=result["message"],
        plan_version=s["plan_version"] + 1,
        round_id=s["round_id"] + 1,
        votes={},
        voted_at={},
        winners=[],
        phase="投票中",
        plan_seen=seen[-100:],
        last_ballot_refresh=b.key,
    )
    s.pop("quick_preview", None)
    return await commit(db, r, u, s)


@api.post("/rooms/{i}/quick-plan")
async def quick_plan(i: int, b: RoomChoiceAction, u=Me, db=DB):
    r, s = choice_editable(i, b, u, db)
    if s.get("quick_preview", {}).get("key") == b.key:
        return ok(snapshot(r, u.id))
    choice_versions(r, s, b)
    check(
        s["phase"] in ("已创建", "收集中", "反馈中"),
        "投票已开始，请先完成本轮投票",
        409,
    )
    choice_ready(s)
    old = s.get("quick_preview", {}).get("plan")
    if s["phase"] != "反馈中":
        refresh(s, db, preserve_requests=True)
    else:
        s["choice_seed"] = secrets.randbits(48)
    excluded = {tuple(sorted((d["id"] for d in old["items"])))} if old else ()
    result = room_plans(s, db, exclude=excluded)
    check(result["plans"], "没有其他可行搭配，请调整条件", 409)
    chosen = result["plans"][0]
    s["quick_preview"] = dict(key=b.key, plan=chosen)
    return await commit(db, r, u, s)


@api.post("/rooms/{i}/quick-confirm")
async def quick_confirm(i: int, b: RoomChoiceAction, u=Me, db=DB):
    r, s = choice_editable(i, b, u, db)
    if any((p.get("quick_key") == b.key for p in s["history"])):
        return ok(snapshot(r, u.id))
    choice_versions(r, s, b)
    check(s["phase"] == "反馈中", "本轮已变化，请重新生成快捷搭配", 409)
    choice_ready(s)
    preview = s.get("quick_preview", {})
    check(preview.get("key") == b.key, "快捷搭配已过期，请重新生成", 409)
    check(len(s["history"]) < 100, "历史已达100轮，请新建聚餐", 409)
    chosen = preview["plan"]
    p = constraints(s)
    for bans in latest_limits(db, s).values():
        p["avoid"].extend(bans)
    by_id = {d["id"]: d for d in menu(db)}
    ids = [d["id"] for d in chosen["items"]]
    check(
        len(set(ids)) == len(ids) == s["count"] and set(s["required"]) <= set(ids),
        "搭配已变化",
        409,
    )
    check(not opposed_ids(s).intersection(ids), "有成员反对该搭配，请重新选择", 409)
    check(
        all(
            (
                d["id"] in by_id
                and by_id[d["id"]]["price"] == d["price"]
                and eligible(by_id[d["id"]], p["avoid"])
                for d in chosen["items"]
            )
        ),
        "菜价或忌口已变化，请重新生成",
        409,
    )
    check(
        not s.get("balanced", True)
        or _within_composition(chosen["items"], meal_composition(s["count"])),
        "搭配不符合荤素要求",
        409,
    )
    chosen = dict(plan(chosen["items"], p["budget"]), id=1)
    s.update(
        phase="已保存",
        plan_version=s["plan_version"] + 1,
        round_id=s["round_id"] + 1,
        plans=[chosen],
        winners=[],
        votes={},
        voted_at={},
    )
    s["history"].append(
        dict(
            chosen,
            version=s["plan_version"],
            round_id=s["round_id"],
            quick=True,
            quick_key=b.key,
        )
    )
    s.pop("quick_preview", None)
    return await commit(db, r, u, s)
