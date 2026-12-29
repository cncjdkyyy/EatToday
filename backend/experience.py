"""本地体验扩展：个人资料、账号安全、房间列表与管理、共同编辑菜单及过期清理。"""

import asyncio, logging, secrets, time
from copy import deepcopy
from contextlib import suppress
from typing import Literal
from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select, delete
from .main import api, DB, Me, ok, password, issue
from .store import Room, RoomSummary, User, Token, Recovery, Session, menu
from .rules import check, money, eligible, rank, generate
from . import rooms

DAY = 86400


def clock():
    return time.time()


def defaults(s):
    now = clock()
    s.setdefault("created_at", now)
    s.setdefault("updated_at", now)
    s.setdefault("expires_at", now + (DAY if s.get("phase") == "已创建" else 7 * DAY))
    s.setdefault("archive_key", secrets.token_hex(16))
    s.setdefault("participants", list(s["members"]))
    s.setdefault("decision", "all")
    s.setdefault("dining_mode", "shared")
    s.setdefault(
        "table",
        dict(
            revision=0,
            items=[],
            confirmations={},
            proposals=[],
            events=[],
            undo=[],
            seen=[],
            finalized=False,
        ),
    )
    return s


def invalidate_table(s):
    if "table" in s and not s["table"].get("finalized"):
        t = s["table"]
        t["revision"] += 1
        t["confirmations"] = {}


def touch(s):
    defaults(s)
    s["updated_at"] = clock()
    if s.get("deleted_at"):
        s["expires_at"] = s["deleted_at"] + DAY
    elif s.get("closed_at"):
        s["expires_at"] = s["closed_at"] + 7 * DAY
    else:
        s["expires_at"] = clock() + (
            DAY if s["phase"] == "已创建" and not s.get("started_at") else 7 * DAY
        )
    s["participants"] = sorted(set(s["participants"]) | set(s["members"]))


def archive(db, r, s, reason):
    defaults(s)
    history = s.get("history", [])
    kinds = sum(len(x.get("items", [])) for x in history)
    for uid in s["participants"]:
        key = (s["archive_key"], int(uid))
        if db.get(RoomSummary, key):
            continue
        db.add(
            RoomSummary(
                archive_key=s["archive_key"],
                user_id=int(uid),
                counts=dict(
                    participated=1,
                    completed=bool(history),
                    completed_rounds=len(history),
                    confirmed_dish_kinds=kinds,
                    reason=reason,
                    archived_at=clock(),
                ),
            )
        )


async def disconnect_room(i, event="room.expired"):
    await rooms.notify(i, 0, event)
    for ws in list(rooms.connections.get(i, {})):
        with suppress(Exception):
            await ws.close(1008)
    rooms.connections.pop(i, None)


async def cleanup():
    expired = []
    with Session() as db:
        for r in db.scalars(select(Room).order_by(Room.id).with_for_update()):
            s = deepcopy(r.state)
            defaults(s)
            if s["expires_at"] <= clock():
                archive(db, r, s, "deleted" if s.get("deleted_at") else "expired")
                expired.append(r.id)
                db.delete(r)
            elif s != r.state:
                r.state = s
        db.commit()
    for i in expired:
        await disconnect_room(i)
    return expired


async def cleanup_loop():
    while True:
        await asyncio.sleep(60)
        try:
            await cleanup()
        except Exception:
            logging.getLogger("uvicorn.error").exception(
                "Room cleanup failed; retry next interval"
            )


class Version(BaseModel):
    snapshot_version: int


class Profile(BaseModel):
    nickname: str = Field(min_length=1, max_length=24)


@api.get("/users/me/profile")
def profile(u=Me, db=DB):
    rec = db.get(Recovery, u.id)
    return ok(
        dict(
            id=u.id,
            username=u.username,
            nickname=u.preferences.get("nickname") or u.username,
            recovery_set=bool(rec),
            recovery_question=rec.question if rec else "",
            body=u.preferences.get("body", {}),
        )
    )


@api.put("/users/me/profile")
async def save_profile(b: Profile, u=Me, db=DB):
    name = b.nickname.strip()
    check(name, "昵称不能全为空格")
    u.preferences = {**u.preferences, "nickname": name}
    changed = []
    for r in db.scalars(select(Room).order_by(Room.id).with_for_update()):
        if str(u.id) in r.state["members"]:
            s = deepcopy(r.state)
            s["members"][str(u.id)]["name"] = name
            r.state = s
            changed.append(r)
    db.commit()
    for r in changed:
        await rooms.notify(r.id, r.snapshot_version)
    return profile(u, db)


class PasswordChange(BaseModel):
    current_password: str = Field(min_length=6, max_length=128)
    new_password: str = Field(min_length=6, max_length=128)
    confirm: str


async def revoke_connections(uid):
    for i, peers in list(rooms.connections.items()):
        for ws, user_id in list(peers.items()):
            if user_id == uid:
                peers.pop(ws, None)
                with suppress(Exception):
                    await ws.close(1008)
        await rooms.notify(i, 0, "member.offline")


@api.put("/users/me/password")
async def change_password(b: PasswordChange, u=Me, db=DB):
    salt, stored = u.password_hash.split(":")
    check(
        secrets.compare_digest(stored, password(b.current_password, salt)),
        "当前密码不正确",
        403,
    )
    check(b.new_password == b.confirm, "两次新密码不一致")
    check(b.new_password != b.current_password, "新密码不能与原密码相同")
    salt = secrets.token_hex(16)
    u.password_hash = salt + ":" + password(b.new_password, salt)
    db.execute(delete(Token).where(Token.user_id == u.id))
    db.commit()
    await revoke_connections(u.id)
    return ok(dict(message="密码已修改，所有旧会话已退出，请重新登录"))


@api.post("/users/me/logout-all")
async def logout_all(u=Me, db=DB):
    db.execute(delete(Token).where(Token.user_id == u.id))
    db.commit()
    await revoke_connections(u.id)
    return ok(dict(message="已退出所有设备"))


@api.get("/users/me/room-stats")
def stats(u=Me, db=DB):
    summaries = list(db.scalars(select(RoomSummary).filter_by(user_id=u.id)))
    active = sum(
        str(u.id) in r.state["members"]
        and not r.state.get("deleted_at")
        and not r.state.get("closed_at")
        and r.state.get("expires_at", clock() + 1) > clock()
        for r in db.scalars(select(Room))
    )
    return ok(
        dict(
            active=active,
            archived=len(summaries),
            completed=sum(bool(x.counts["completed"]) for x in summaries),
            completed_rounds=sum(x.counts["completed_rounds"] for x in summaries),
            confirmed_dish_kinds=sum(
                x.counts["confirmed_dish_kinds"] for x in summaries
            ),
            note="仅聚餐计数，不代表实际摄入或实际花费；实际吃过的份量请另记饮食",
        )
    )


@api.get("/rooms")
async def room_list(u=Me, db=DB):
    await cleanup()
    items = []
    for r in db.scalars(select(Room).order_by(Room.id.desc())):
        s = r.state
        if str(u.id) not in s["members"]:
            continue
        defaults(s)
        if s.get("deleted_at"):
            continue
        items.append(
            dict(
                id=r.id,
                name=s["name"],
                owner_id=r.owner_id,
                phase=s["phase"],
                members=len(s["members"]),
                expires_at=s["expires_at"],
                deleted=bool(s.get("deleted_at")),
                closed=bool(s.get("closed_at")),
            )
        )
    return ok(items)


class Management(Version):
    type: Literal[
        "close", "delete", "restore", "extend", "leave", "transfer", "settings"
    ]
    member_id: int | None = None
    days: int = Field(7, ge=1, le=30)
    decision: Literal["owner", "all"] | None = None
    dining_mode: Literal["shared", "individual"] | None = None


@api.post("/rooms/{i}/manage")
async def manage(i: int, b: Management, u=Me, db=DB):
    r = rooms.access(db, i, u.id, True)
    s = deepcopy(r.state)
    defaults(s)
    check(b.snapshot_version == r.snapshot_version, "房间已变化，请刷新", 409)
    owner = r.owner_id == u.id
    check(owner or b.type == "leave", "仅房主可操作", 403)
    if b.type == "leave":
        others = [k for k in s["members"] if k != str(u.id)]
        if owner and s.get("closed_at"):
            pass
        elif owner and others:
            check(str(b.member_id) in others, "请选择接任房主，转交后即可退出")
            r.owner_id = b.member_id
        elif owner:
            s["closed_at"] = clock()
            s["phase"] = "已结束"
        del s["members"][str(u.id)]
        s["votes"].pop(str(u.id), None)
        s["feedback"] = {
            k: v for k, v in s["feedback"].items() if not k.startswith(str(u.id) + ":")
        }
        t = s["table"]
        if not t["finalized"]:
            t["items"] = [x for x in t["items"] if x.get("assigned_to") != str(u.id)]
            invalidate_table(s)
        for proposal in t["proposals"]:
            if proposal["member"] == str(u.id) and proposal["status"] == "pending":
                proposal.update(status="withdraw", reason="成员已退出")
        for request in s["requests"]:
            if request["member"] == str(u.id) and request["status"] == "待处理":
                request.update(status="已撤回", reason="成员已退出")
        if s["members"] and not s.get("closed_at") and s["phase"] != "已保存":
            rooms.refresh(s, db, preserve_requests=True)
    elif b.type == "transfer":
        check(
            str(b.member_id) in s["members"] and b.member_id != u.id,
            "请选择房间内另一名成员",
        )
        r.owner_id = b.member_id
    elif b.type in ("close", "delete"):
        s["closed_at"] = s.get("closed_at", clock())
        s["phase"] = "已结束"
        if b.type == "delete":
            s["deleted_at"] = clock()
    elif b.type == "restore":
        check(bool(s.get("deleted_at")), "该房间尚未删除")
        s.pop("deleted_at", None)
        s["phase"] = "已结束"
        s["closed_at"] = clock()
    elif b.type == "extend":
        s["expires_at"] = clock() + b.days * DAY
    elif b.type == "settings":
        check(not s.get("closed_at"), "已结束房间不可编辑")
        if b.dining_mode and b.dining_mode != s["dining_mode"]:
            check(not s["table"]["items"], "请先清空草稿菜单再切换共享/各选一份")
            s["dining_mode"] = b.dining_mode
        if b.decision:
            s["decision"] = b.decision
            invalidate_table(s)
    if b.type != "extend":
        touch(s)
    r.state = s
    db.commit()
    await rooms.notify(i, r.snapshot_version)
    if b.type == "leave":
        peers = rooms.connections.get(i, {})
        for ws, uid in list(peers.items()):
            if uid == u.id:
                peers.pop(ws, None)
                with suppress(Exception):
                    await ws.close(1008)
    return ok(dict(left=True) if b.type == "leave" else rooms.snapshot(r, u.id))


class TableAction(Version):
    operation: Literal[
        "add",
        "update",
        "remove",
        "clear",
        "undo",
        "fill",
        "from-plan",
        "confirm",
        "save",
        "new-round",
        "propose",
        "accept",
        "reject",
        "withdraw",
        "comment",
    ]
    key: str = Field(min_length=1, max_length=80)
    dish_id: int | None = None
    entry_id: str | None = None
    proposal_id: str | None = None
    quantity: int = Field(1, ge=1, le=20)
    price: float | None = None
    locked: bool | None = None
    replacement_id: int | None = None
    assigned_to: str | None = None
    plan_id: int | None = None
    text: str = Field("", max_length=300)
    kind: Literal["add", "update", "remove"] = "add"


def dish_map(db, s):
    return {d["id"]: d for d in menu(db) + s.get("custom_menu", [])}


def validate_table(db, s):
    p = rooms.constraints(s)
    for bans in rooms.latest_limits(db, s).values():
        p["avoid"].extend(bans)
    byid = dish_map(db, s)
    total = 0
    check(len(s["table"]["items"]) <= 24, "本桌最多24条，超出请拆分聚餐")
    for item in s["table"]["items"]:
        dish = byid.get(item["dish_id"])
        check(dish, "菜品不存在", 409)
        check(
            eligible(dish, p["avoid"]) and bool(dish["ingredients"]),
            "菜品与成员忌口冲突或配料不明，请先核对配料",
        )
        check(
            1 <= item["quantity"] <= 20 and item["unit_price"] > 0, "份数或价格不正确"
        )
        if s["dining_mode"] == "individual":
            check(item.get("assigned_to") in s["members"], "各选一份模式须指定用餐成员")
        total += item["quantity"] * item["unit_price"]
    check(
        total <= p["budget"],
        f"本桌合计￥{total / 100:.2f}超过当前上限￥{p['budget'] / 100:.2f}；请换菜或协商预算",
    )
    return total


def new_item(db, s, b, uid):
    d = dish_map(db, s).get(b.dish_id)
    check(d, "请选择有效菜品")
    return dict(
        id=secrets.token_hex(6),
        dish_id=d["id"],
        name=d["name"],
        category=d["category"],
        unit=d.get("unit", "份"),
        quantity=b.quantity,
        unit_price=money(b.price) if b.price is not None else d["price"],
        locked=bool(b.locked),
        assigned_to=(b.assigned_to or str(uid))
        if s["dining_mode"] == "individual"
        else None,
    )


def apply_edit(db, s, b, uid):
    t = s["table"]
    op = b.kind if b.operation == "accept" else b.operation
    if op == "add":
        t["items"].append(new_item(db, s, b, uid))
    elif op in ("update", "remove"):
        item = next((x for x in t["items"] if x["id"] == b.entry_id), None)
        check(item, "菜单条目已变化，请刷新", 409)
        if op == "remove":
            t["items"].remove(item)
        elif b.replacement_id:
            check(not item["locked"], "请先解锁这道菜再替换")
            replacement = b.model_copy(update=dict(dish_id=b.replacement_id))
            fresh = new_item(db, s, replacement, uid)
            fresh["id"] = item["id"]
            t["items"][t["items"].index(item)] = fresh
        else:
            item["quantity"] = b.quantity
            if b.price is not None:
                item["unit_price"] = money(b.price)
            if b.locked is not None:
                item["locked"] = b.locked
            item["assigned_to"] = (
                (b.assigned_to or item.get("assigned_to") or str(uid))
                if s["dining_mode"] == "individual"
                else None
            )


@api.post("/rooms/{i}/table")
async def table_change(i: int, b: TableAction, u=Me, db=DB):
    r = rooms.access(db, i, u.id, True)
    s = deepcopy(r.state)
    defaults(s)
    t = s["table"]
    uid = str(u.id)
    if b.key in t["seen"]:
        return ok(rooms.snapshot(r, u.id))
    check(
        b.snapshot_version == r.snapshot_version,
        "菜单已被其他人修改，请刷新后再试",
        409,
    )
    check(not s.get("closed_at") and not s.get("deleted_at"), "房间已结束或删除", 409)
    owner = r.owner_id == u.id
    check(
        owner or b.operation in ("propose", "withdraw", "comment", "confirm"),
        "成员请提交修改建议，由房主确认",
        403,
    )
    check(
        not t["finalized"] or b.operation == "new-round",
        "清单已保存，请复制为新一轮再修改",
        409,
    )
    before = deepcopy(t["items"])
    edit = False
    event = b.operation
    if b.operation in ("add", "update", "remove"):
        apply_edit(db, s, b, u.id)
        edit = True
    elif b.operation == "clear":
        t["items"] = []
        edit = True
    elif b.operation == "undo":
        check(t["undo"], "没有可撤销的菜单修改")
        t["items"] = t["undo"].pop()
        edit = True
    elif b.operation == "propose":
        check(b.text.strip() or b.dish_id or b.entry_id, "请选择菜品或填写原因")
        if b.kind == "add":
            new_item(db, s, b, u.id)
        else:
            check(
                any(x["id"] == b.entry_id for x in t["items"]),
                "建议的菜已不在菜单中",
                409,
            )
        check(
            sum(x["status"] == "pending" for x in t["proposals"]) < 50,
            "待处理建议过多，请先处理",
        )
        t["proposals"].append(
            dict(
                id=secrets.token_hex(6),
                member=uid,
                status="pending",
                details=b.model_dump(),
                created_at=clock(),
            )
        )
    elif b.operation in ("accept", "reject", "withdraw"):
        proposal = next((x for x in t["proposals"] if x["id"] == b.proposal_id), None)
        check(proposal and proposal["status"] == "pending", "建议已处理或不存在", 409)
        if b.operation == "withdraw":
            check(proposal["member"] == uid, "只能撤回自己的建议", 403)
        if b.operation == "accept":
            data = {
                **proposal["details"],
                "operation": "accept",
                "snapshot_version": b.snapshot_version,
                "key": b.key,
            }
            apply_edit(db, s, TableAction(**data), int(proposal["member"]))
            edit = True
        proposal.update(status=b.operation, reason=b.text)
    elif b.operation == "comment":
        check(b.text.strip(), "请填写讨论内容")
    elif b.operation == "from-plan":
        p = next((x for x in s["plans"] if x["id"] == b.plan_id), None)
        check(p, "方案已变化", 409)
        t["items"] = [
            new_item(
                db,
                s,
                b.model_copy(update=dict(dish_id=d["id"], quantity=1, price=None)),
                u.id,
            )
            for d in p["items"]
        ]
        edit = True
    elif b.operation == "fill":
        byid = dish_map(db, s)
        fixed = [x for x in t["items"] if x["locked"]]
        p = rooms.constraints(s)
        for bans in rooms.latest_limits(db, s).values():
            p["avoid"].extend(bans)
        check(len(fixed) < s["count"], "锁定菜已达到目标菜品数，可先解锁或增加目标数量")
        check(
            len({x["dish_id"] for x in fixed}) == len(fixed),
            "同菜多条请合并份数后再补齐",
        )
        fixed_byid = {x["dish_id"]: x for x in fixed}
        pool = []
        for d in byid.values():
            if not d["ingredients"]:
                continue
            cost = (
                fixed_byid[d["id"]]["unit_price"] * fixed_byid[d["id"]]["quantity"]
                if d["id"] in fixed_byid
                else d["price"]
            )
            pool.append(dict(d, price=cost))
        result = generate(
            pool,
            dict(p, composition=s.get("balanced", True)),
            s["count"],
            list(fixed_byid),
        )
        check(
            result["plans"],
            "锁定后无法按当前搭配规则补齐，请解锁、减少菜数、切换自由搭配或调整预算",
        )
        t["items"] = fixed + [
            new_item(
                db,
                s,
                b.model_copy(update=dict(dish_id=d["id"], quantity=1, price=None)),
                u.id,
            )
            for d in result["plans"][0]["items"]
            if d["id"] not in fixed_byid
        ]
        edit = True
    elif b.operation == "confirm":
        check(t["items"], "本桌菜单为空")
        validate_table(db, s)
        t["confirmations"][uid] = t["revision"]
    elif b.operation == "save":
        check(len(s["history"]) < 100, "历史已达100轮，请结束本房间并新建聚餐")
        check(t["items"], "请先选择菜品")
        total = validate_table(db, s)
        check(
            not any(x["status"] == "pending" for x in t["proposals"]),
            "请先处理本桌菜单建议",
        )
        if s["decision"] == "all":
            check(
                all(
                    t["confirmations"].get(member) == t["revision"]
                    for member in s["members"]
                ),
                "请等待所有当前成员确认这一版菜单",
                409,
            )
        t["finalized"] = True
        s["round_id"] += 1
        history_items = [
            dict(
                dish_map(db, s)[x["dish_id"]],
                quantity=x["quantity"],
                price=x["quantity"] * x["unit_price"],
                unit_price=x["unit_price"],
                assigned_to=x.get("assigned_to"),
            )
            for x in t["items"]
        ]
        s["history"].append(
            dict(
                id=len(s["history"]) + 1,
                items=history_items,
                total=total,
                balance=rooms.constraints(s)["budget"] - total,
                categories=sorted({d["category"] for d in history_items}),
                review=[],
                version=t["revision"],
                round_id=s["round_id"],
                table=True,
            )
        )
        s["phase"] = "已保存"
    elif b.operation == "new-round":
        t["finalized"] = False
        t["confirmations"] = {}
        t["revision"] += 1
        t["undo"] = []
        rooms.refresh(s, db, new_round=True)
        edit = False
    if edit:
        validate_table(db, s)
        if b.operation != "undo":
            t["undo"] = (t["undo"] + [before])[-15:]
        t["revision"] += 1
        t["confirmations"] = {}
        # 共同编辑本桌菜单后，旧的方案投票立即失效，房间回到候选反馈阶段。
        if s["phase"] in ("投票中", "已确认", "已保存"):
            s.update(
                phase="反馈中",
                votes={},
                winners=[],
                plans=[],
                plan_version=s["plan_version"] + 1,
            )
    t["events"] = (
        t["events"]
        + [
            dict(
                member=uid,
                action=event,
                text=b.text,
                at=clock(),
                revision=t["revision"],
            )
        ]
    )[-60:]
    t["seen"] = (t["seen"] + [b.key])[-100:]
    s.setdefault("started_at", clock())
    return await rooms.commit(db, r, u, s)


class CustomFood(Version):
    name: str = Field(min_length=1, max_length=60)
    price: float
    unit: str = Field("份", min_length=1, max_length=12)
    ingredients: list[str] = Field(default_factory=list, max_length=50)
    restaurant: str = Field("", max_length=60)


@api.post("/rooms/{i}/custom-food")
async def custom_food(i: int, b: CustomFood, u=Me, db=DB):
    r = rooms.access(db, i, u.id, True)
    check(r.owner_id == u.id, "仅房主可维护本次菜单", 403)
    check(r.snapshot_version == b.snapshot_version, "房间已变化，请刷新", 409)
    s = deepcopy(r.state)
    check(not s.get("closed_at") and not s.get("deleted_at"), "房间已关闭", 409)
    foods = s.setdefault("custom_menu", [])
    check(len(foods) < 100, "本次最多录入100道菜")
    check(b.name.strip(), "请输入菜名")
    foods.append(
        dict(
            id=-len(foods) - 1,
            name=b.name.strip(),
            price=money(b.price),
            unit=b.unit,
            ingredients=sorted({x.strip() for x in b.ingredients if x.strip()}),
            category="本次菜单",
            cuisine=b.restaurant or "本次餐厅",
            taste="未标注",
            nutrition=None,
            source="房主录入，配料与价格以商家为准",
            scene="本次餐厅",
        )
    )
    return await rooms.commit(db, r, u, s)


class BodyProfile(BaseModel):
    sex: Literal["male", "female", "unspecified"] | None = None
    age: int | None = Field(None, ge=1, le=120)
    weight_kg: float | None = Field(None, ge=20, le=300, allow_inf_nan=False)
    height_cm: float | None = Field(None, ge=80, le=250, allow_inf_nan=False)
    activity: Literal["light", "moderate", "high"] | None = None
    general_adult: bool = False


@api.put("/users/me/body")
def save_body(b: BodyProfile, u=Me, db=DB):
    u.preferences = {**u.preferences, "body": b.model_dump()}
    db.commit()
    return profile(u, db)


class HealthPlan(BaseModel):
    goal: Literal["maintain", "loss", "gain"] = "maintain"
    mode: Literal["auto", "custom"] = "auto"
    target: int | None = Field(None, gt=0)


@api.put("/users/me/health-plan")
def save_health_plan(b: HealthPlan, u=Me, db=DB):
    from .nutrition import reference

    check(b.mode != "custom" or b.target is not None, "自定义模式请输入每日能量参考")
    u.preferences = {
        **u.preferences,
        "health_goal": b.goal,
        "target": b.target if b.mode == "custom" else None,
    }
    db.commit()
    return ok(reference(u.preferences["target"], u.preferences.get("body"), b.goal))
