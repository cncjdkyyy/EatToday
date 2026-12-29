"""FastAPI 应用入口：账号、偏好、菜品推荐、饮食记录与个人餐单接口。"""

import hashlib, secrets, time, logging, random, unicodedata, asyncio, os
from datetime import date, timedelta
from collections import Counter, OrderedDict
from threading import Lock
from contextlib import asynccontextmanager
from fastapi import FastAPI, APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, Field, ConfigDict, ValidationError
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm.exc import StaleDataError
from .store import (
    init,
    User,
    Token,
    Recovery,
    Dish,
    Record,
    Favorite,
    session,
    owned,
    menu,
    PersonalMeal,
)
from .rules import check, money, rank, generate, random_one, plan, canonical, eligible
from . import nutrition


@asynccontextmanager
async def lifespan(app):
    init()
    rooms.upgrade_rooms()
    await experience.cleanup()
    cleanup_task = asyncio.create_task(experience.cleanup_loop())
    warmup_task = (
        asyncio.create_task(asyncio.to_thread(ocr.warmup))
        if os.getenv("OCR_ENABLED", "1") == "1"
        else None
    )
    try:
        yield
    finally:
        cleanup_task.cancel()
        try:
            await cleanup_task
        except asyncio.CancelledError:
            pass
        if warmup_task and not warmup_task.done():
            warmup_task.cancel()


app = FastAPI(title="今天吃啥", lifespan=lifespan)
api = APIRouter(prefix="/api/v1")
DB = Depends(session)


@app.middleware("http")
async def trace(request: Request, call_next):
    request.state.trace = secrets.token_hex(8)
    start = time.perf_counter()
    response = await call_next(request)
    response.headers["X-Trace-ID"] = request.state.trace
    logging.getLogger("uvicorn.error").info(
        "%s %s %s %.1fms %s",
        request.method,
        request.url.path,
        response.status_code,
        (time.perf_counter() - start) * 1000,
        request.state.trace,
    )
    return response


@app.exception_handler(HTTPException)
@app.exception_handler(RequestValidationError)
@app.exception_handler(StaleDataError)
@app.exception_handler(IntegrityError)
async def error(request, exc):
    code, msg = 409, "数据已变化或已存在，请刷新"
    if isinstance(exc, HTTPException):
        code, msg = exc.status_code, exc.detail
    if isinstance(exc, RequestValidationError):
        code, msg = 422, "请检查必填项、数值范围及格式"
    return JSONResponse(
        dict(code=code, message=msg, detail=msg, trace_id=request.state.trace),
        status_code=code,
    )


def ok(data):
    return {"data": data}


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def identity(db, authorization):
    check(authorization.startswith("Bearer "), "请登录", 401)
    token = db.get(Token, digest(authorization[7:]))
    check(token and token.expires > time.time(), "会话已过期，请登录", 401)
    return db.get(User, token.user_id)


def current(db=DB, authorization: str = Header("")):
    return identity(db, authorization)


Me = Depends(current)


class Account(BaseModel):
    username: str = Field(min_length=1, max_length=48, pattern=r"^[\w.-]+$")
    password: str = Field(min_length=6, max_length=128)


class Registration(Account):
    nickname: str = Field("", max_length=24)
    confirm: str | None = None
    question: str = Field("", max_length=80)
    answer: str = Field("", max_length=128)


def password(p, salt):
    return hashlib.pbkdf2_hmac("sha256", p.encode(), salt.encode(), 600000).hex()


def recovery_digest(answer, salt):
    normalized = unicodedata.normalize("NFKC", answer).strip().casefold()
    return hashlib.pbkdf2_hmac(
        "sha256", normalized.encode(), salt.encode(), 600000
    ).hex()


def issue(db, u):
    token = secrets.token_urlsafe(32)
    db.add(Token(id=digest(token), user_id=u.id, expires=int(time.time()) + 86400))
    db.commit()
    return ok(
        dict(
            token=token,
            id=u.id,
            username=u.username,
            nickname=u.preferences.get("nickname") or u.username,
        )
    )


@api.post("/auth/register")
def register(a: Registration, db=DB):
    check(a.confirm is None or a.confirm == a.password, "两次密码不一致，请重新确认")
    question, answer = a.question.strip(), a.answer.strip()
    check(question and answer, "注册必须填写密保问题和答案")
    check(
        not db.scalar(select(User.id).filter_by(username=a.username)),
        "用户名已被使用，请换一个",
        409,
    )
    salt = secrets.token_hex(16)
    u = User(
        username=a.username,
        preferences={"nickname": a.nickname.strip()},
        password_hash=salt + ":" + password(a.password, salt),
    )
    db.add(u)
    db.flush()
    if question:
        answer_salt = secrets.token_hex(16)
        db.add(
            Recovery(
                user_id=u.id,
                question=question,
                answer_hash=answer_salt + ":" + recovery_digest(answer, answer_salt),
            )
        )
    return issue(db, u)


@api.post("/auth/login")
def login(a: Account, db=DB):
    u = db.scalar(select(User).filter_by(username=a.username))
    check(u, "账号或密码错误", 401)
    salt, h = u.password_hash.split(":")
    check(secrets.compare_digest(h, password(a.password, salt)), "账号或密码错误", 401)
    return issue(db, u)


class RecoveryName(BaseModel):
    username: str = Field(min_length=1, max_length=48, pattern=r"^[\w.-]+$")


class ResetPassword(RecoveryName):
    answer: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=6, max_length=128)
    confirm: str | None = None


class RecoverySettings(BaseModel):
    password: str = Field(min_length=6, max_length=128)
    question: str = Field(min_length=1, max_length=80)
    answer: str = Field(min_length=1, max_length=128)


@api.put("/users/me/recovery")
def set_recovery(a: RecoverySettings, u=Me, db=DB):
    salt, h = u.password_hash.split(":")
    check(secrets.compare_digest(h, password(a.password, salt)), "当前密码不正确", 403)
    question, answer = a.question.strip(), a.answer.strip()
    check(question and answer, "请填写密保问题和答案")
    salt = secrets.token_hex(16)
    db.merge(
        Recovery(
            user_id=u.id,
            question=question,
            answer_hash=salt + ":" + recovery_digest(answer, salt),
        )
    )
    db.commit()
    return ok(dict(message="密保设置已更新"))


# 单进程课程服务：按账号限制密保重置的尝试频率（5 分钟内最多 5 次）。
reset_attempts = OrderedDict()
reset_lock = Lock()


def reserve_reset(uid):
    with reset_lock:
        now = time.monotonic()
        recent = [t for t in reset_attempts.get(uid, []) if now - t < 300]
        check(len(recent) < 5, "尝试次数过多，请稍后再试", 429)
        reset_attempts[uid] = recent + [now]
        reset_attempts.move_to_end(uid)
        if len(reset_attempts) > 2048:
            reset_attempts.popitem(last=False)


@api.post("/auth/recover/question")
def recover_question(a: RecoveryName, db=DB):
    u = db.scalar(select(User).filter_by(username=a.username))
    rec = db.get(Recovery, u.id) if u else None
    check(rec, "该账号未设置密保问题，无法找回密码", 404)
    return ok(dict(question=rec.question))


@api.post("/auth/recover/reset")
def reset_password(a: ResetPassword, db=DB):
    check(a.confirm is None or a.confirm == a.password, "两次密码不一致，请重新确认")
    u = db.scalar(select(User).filter_by(username=a.username))
    rec = db.get(Recovery, u.id) if u else None
    check(rec, "该账号未设置密保问题，无法找回密码", 404)
    reserve_reset(u.id)
    answer_salt, answer_hash = rec.answer_hash.split(":")
    check(
        secrets.compare_digest(answer_hash, recovery_digest(a.answer, answer_salt)),
        "密保答案不正确",
    )
    salt = secrets.token_hex(16)
    u.password_hash = salt + ":" + password(a.password, salt)
    db.execute(delete(Token).where(Token.user_id == u.id))
    db.commit()
    with reset_lock:
        reset_attempts.pop(u.id, None)
    return ok(dict(message="密码已重置，请使用新密码登录"))


class Pref(BaseModel):
    model_config = ConfigDict(extra="forbid")
    taste: list[str] = []
    cuisine: list[str] = []
    goal: list[str] = []
    budget: float = 30
    minimum: float = 0
    no_budget: bool = False
    target: int | None = Field(None, gt=0)


class Choice(Pref):
    avoid: list[str] = []
    count: int = Field(4, ge=1, le=8)
    people: int = Field(1, ge=1, le=8)
    slices: int = Field(1, ge=1, le=8)


class Combo(Choice):
    required: list[int] = Field(default_factory=list, max_length=8)


class Replacement(Combo):
    ids: list[int]
    old: int
    new: int


def params(u, b, *, meal=False):
    p = Pref().model_dump() | u.preferences | b.model_dump(exclude_unset=True)
    if meal:
        # 套餐使用整桌总额，个人单菜的上下限不参与。
        p.update(minimum=0, no_budget=False)
    elif (
        isinstance(b, Choice)
        and "budget" in b.model_fields_set
        and "no_budget" not in b.model_fields_set
    ):
        p["no_budget"] = False
    p["budget"] = money(p["budget"])
    p["min"] = money(p["minimum"], True)
    check(p["min"] <= p["budget"], "最低预算不能高于上限")
    if p.pop("no_budget", False):
        p["unlimited"] = True
    p["avoid"] = u.restrictions + p.get("avoid", [])
    return p


@api.get("/users/me/preferences")
def prefs(u=Me):
    return ok(Pref().model_dump() | u.preferences | dict(avoid=u.restrictions))


class PreferenceUpdate(Pref):
    avoid: list[str] = Field(default_factory=list, max_length=100)


async def commit_preferences(db, u, values):
    previous = u.restrictions
    u.restrictions = sorted({canonical(x) for x in values if x.strip()})
    changed = rooms.update_restrictions(db, u) if previous != u.restrictions else []
    db.commit()
    for room in changed:
        await rooms.notify(room.id, room.snapshot_version)


@api.put("/users/me/preferences")
async def save(b: PreferenceUpdate, u=Me, db=DB):
    params(u, b)
    fields = b.model_dump(exclude_unset=True)
    values = fields.pop("avoid", u.restrictions)
    u.preferences = u.preferences | fields
    await commit_preferences(db, u, values)
    return prefs(u)


@api.get("/users/me/restrictions")
def avoid(u=Me):
    return ok(u.restrictions)


@api.post("/users/me/restrictions")
@api.delete("/users/me/restrictions")
async def restrict(request: Request, ingredient: str, u=Me, db=DB):
    x = canonical(ingredient)
    check(x)
    values = set(u.restrictions)
    if request.method == "POST":
        values.add(x)
    else:
        values.discard(x)
    await commit_preferences(db, u, values)
    return avoid(u)


@api.get("/dishes")
def dishes(
    q: str = "", category: str = "", taste: str = "", max_price: float = 99999, db=DB
):
    cap = money(max_price)
    return ok(
        [
            d
            for d in menu(db)
            if d["price"] <= cap
            and (not category or category == d["category"])
            and (not taste or taste == d["taste"])
            and q
            in " ".join(
                [d["name"], d["category"], d["taste"], d["cuisine"], *d["ingredients"]]
            )
        ]
    )


@api.get("/dishes/{i}")
def detail(i: int, db=DB):
    item = next((d for d in menu(db) if d["id"] == i), None)
    check(item, "未找到菜品", 404)
    return ok(item)


def nutrition_rows(db, u):
    """当前用户全部饮食记录，附带营养数值。"""
    dishes = {d["id"]: d for d in menu(db)}
    return [nutrition.enrich(r, dishes) for r in records(None, u, db)["data"]]


def today_advice(db, u):
    rows = [
        r for r in nutrition_rows(db, u) if r["record_date"] == date.today().isoformat()
    ]
    result = nutrition.analyze(
        rows,
        (u.preferences or {}).get("target"),
        u.restrictions,
        (u.preferences or {}).get("body"),
        (u.preferences or {}).get("health_goal", "maintain"),
    )
    return nutrition.advice(result, for_recommendation=True)


def no_match(dishes, p):
    budgeted = rank(dishes, dict(p, avoid=[]))
    if not budgeted:
        return "当前预算区间内没有菜品，请调整最低价或最高价"
    if not any(d["ingredients"] for d in budgeted):
        return "当前价位只有食材待核对的菜品，请调整预算或自行核对菜单"
    return "当前价位的菜品与忌口冲突或食材不完整，请扩大预算范围"


@api.post("/recommendations")
def rec(b: Choice, u=Me, db=DB):
    dishes, p = menu(db), params(u, b)
    items = rank(dishes, p)
    specs = today_advice(db, u) if items else []
    if specs:
        boosted = []
        for item in items:
            labels = [s["label"] for s in specs if nutrition.matches(s["key"], item)]
            if labels:
                item = dict(
                    item,
                    score=round(
                        item["score"]
                        + sum(s["weight"] for s in specs if s["label"] in labels),
                        3,
                    ),
                    tags=labels,
                    reason=(
                        " · ".join(labels)
                        if item["reason"] == "综合推荐"
                        else item["reason"] + " · " + " · ".join(labels)
                    ),
                )
            boosted.append(item)
        items = sorted(boosted, key=lambda d: -d["score"])
    return ok(
        dict(
            items=items,
            advice=[s["text"] for s in specs],
            message="" if items else no_match(dishes, p),
        )
    )


@api.post("/recommendations/random")
def pick(b: Choice, u=Me, db=DB):
    dishes, p = menu(db), params(u, b)
    rows = [d for d in rank(dishes, p) if d["ingredients"]]
    if not rows:
        raise HTTPException(400, no_match(dishes, p))
    advice = [s["text"] for s in today_advice(db, u)]
    if b.slices == 1:
        return ok(dict(random_one(rows), advice=advice))
    n = min(b.slices, len(rows))
    candidates = random.sample(rows, n)
    return ok(
        dict(pick=random.choice(candidates), candidates=candidates, advice=advice)
    )


@api.post("/meal-plans")
def meals(b: Combo, u=Me, db=DB):
    dishes = menu(db)
    p = params(u, b, meal=True)
    pool = rank(dishes, p)
    check(
        set(b.required) <= {d["id"] for d in pool},
        "指定菜品与预算或忌口冲突，请调整预算或移除指定菜品",
    )
    check(len(set(b.required)) <= b.count, "指定菜品太多，请增加菜品数")
    result = generate(dishes, p, b.count, b.required)
    if not result["plans"]:
        result["message"] = (
            "可选菜品数量不足，请减少菜品数或调整预算"
            if len(pool) < b.count
            else "组合超出总预算，请提高预算或减少菜品数"
        )
    result["candidates"] = [
        {key: d[key] for key in ("id", "name", "price")} for d in pool
    ]
    return ok(result)


@api.post("/meal-plans/replace")
def replace(b: Replacement, u=Me, db=DB):
    check(
        set(b.required) <= set(b.ids)
        and b.old not in b.required
        and b.old in b.ids
        and b.new not in b.ids
        and len(set(b.ids)) == len(b.ids) == b.count
    )
    p = params(u, b, meal=True)
    ids = (set(b.ids) - {b.old}) | {b.new}
    items = [d for d in rank(menu(db), p) if d["id"] in ids]
    check(len(items) == b.count, "新组合不符合条件")
    return ok(plan(items, p["budget"]))


@api.get("/favorites")
def favorites(u=Me, db=DB):
    ids = set(db.scalars(select(Favorite.dish_id).filter_by(user_id=u.id)))
    return ok([d for d in menu(db) if d["id"] in ids])


@api.post("/favorites")
@api.delete("/favorites")
def star(request: Request, dish_id: int, u=Me, db=DB):
    check(db.get(Dish, dish_id))
    row = db.get(Favorite, (u.id, dish_id))
    if request.method == "POST" and not row:
        db.add(Favorite(user_id=u.id, dish_id=dish_id))
    if request.method == "DELETE" and row:
        db.delete(row)
    db.commit()
    return favorites(u, db)


class Nutrition(BaseModel):
    energy_kcal: float = Field(ge=0, le=1000)
    protein_g: float = Field(ge=0, le=100)
    fat_g: float = Field(ge=0, le=100)
    carbs_g: float = Field(ge=0, le=100)


class Meal(BaseModel):
    record_date: date
    portion: float = Field(gt=0, le=10000)
    dish_id: int | None = None
    dish_name: str = ""
    category: str = "未分类"
    nutrition: Nutrition | None = None


def record_data(r):
    return dict(id=r.id, record_date=r.record_date, **r.details)


def fill(db, r, b, commit=True):
    d = db.get(Dish, b.dish_id) if b.dish_id else None
    check(d if b.dish_id is not None else b.dish_name.strip(), "请选择菜品或填写菜名")
    r.record_date = b.record_date.isoformat()
    custom = None
    basis = None
    source = None
    if b.nutrition is not None:
        custom = b.nutrition.model_dump()
        basis, source = custom, nutrition.LABEL_SOURCE
    elif d and (d.nutrition or {}).get("source"):
        basis, source = d.nutrition, d.nutrition["source"]
    elif not d:
        # 文字记录里修改包装食品的份量时，保留原营养成分表的每 100 克数值。
        try:
            custom = Nutrition(
                **(r.details or {}).get("custom_nutrition", {})
            ).model_dump()
        except (ValidationError, TypeError):
            custom = None
        if custom:
            basis, source = custom, nutrition.LABEL_SOURCE

    def per(key):
        value = basis.get(key) if basis else None
        return round(value * b.portion / 100, 1) if value is not None else None

    r.details = dict(
        dish_id=b.dish_id,
        dish_name=d.name if d else b.dish_name,
        category=d.category if d else b.category or "未分类",
        portion=b.portion,
        estimated_kcal=per("energy_kcal"),
        protein_g=per("protein_g"),
        fat_g=per("fat_g"),
        carbs_g=per("carbs_g"),
        source=source,
    )
    if custom:
        r.details["custom_nutrition"] = custom
    db.add(r)
    if commit:
        db.commit()
    return ok(record_data(r))


@api.post("/records")
def add(
    b: Meal, u=Me, db=DB, idempotency_key: str | None = Header(None, max_length=64)
):
    if idempotency_key:
        existing = db.scalar(
            select(Record).filter_by(user_id=u.id, request_id=idempotency_key)
        )
        if existing:
            return ok(record_data(existing))
    return fill(db, Record(user_id=u.id, request_id=idempotency_key), b)


@api.put("/records/{i}")
def edit(i: int, b: Meal, u=Me, db=DB):
    return fill(db, owned(db, Record, i, u), b)


@api.delete("/records/{i}")
def remove(i: int, u=Me, db=DB):
    db.delete(owned(db, Record, i, u))
    db.commit()
    return ok(i)


@api.get("/records")
def records(day: date | None = None, u=Me, db=DB, days: int = 1):
    stmt = select(Record).filter_by(user_id=u.id)
    if day:
        check(days in (1, 7))
        start = (day - timedelta(days=days - 1)).isoformat()
        stmt = stmt.where(Record.record_date.between(start, day.isoformat()))
    return ok(
        [record_data(r) for r in db.scalars(stmt.order_by(Record.record_date.desc()))]
    )


@api.get("/records/summary")
def summary(day: date, days: int = 1, u=Me, db=DB):
    check(days in (1, 7))
    start = (day - timedelta(days=days - 1)).isoformat()
    rows = [
        r
        for r in records(None, u, db)["data"]
        if start <= r["record_date"] <= day.isoformat()
    ]
    calories = [r["estimated_kcal"] for r in rows if r["estimated_kcal"] is not None]
    return ok(
        dict(
            count=len(rows),
            categories=Counter(r["category"] for r in rows),
            estimated_kcal=sum(calories)
            if rows and len(calories) == len(rows)
            else None,
            target=nutrition.reference(
                u.preferences.get("target"),
                u.preferences.get("body"),
                u.preferences.get("health_goal", "maintain"),
            )["energy_kcal"]
            * days,
            sources=sorted({r["source"] for r in rows if r["source"]}),
        )
    )


@api.get("/records/analysis")
def record_analysis(day: date, u=Me, db=DB):
    rows = nutrition_rows(db, u)
    today = [r for r in rows if r["record_date"] == day.isoformat()]
    result = nutrition.analyze(
        today,
        (u.preferences or {}).get("target"),
        u.restrictions,
        (u.preferences or {}).get("body"),
        (u.preferences or {}).get("health_goal", "maintain"),
    )
    result["trend"] = nutrition.trend(rows, day, 7)
    result["day"] = day.isoformat()
    return ok(result)


# ========== 个人餐单：保存的是待吃清单，只有 consume 接口才会转换成实际饮食记录 ==========


class PersonalEntry(BaseModel):
    dish_id: int
    quantity: int = Field(1, ge=1, le=20)
    locked: bool = False


class PersonalSelection(BaseModel):
    entries: list[PersonalEntry] = Field(min_length=1, max_length=8)
    budget: float = Field(gt=0)
    people: int = Field(1, ge=1, le=8)
    avoid: list[str] = Field(default_factory=list, max_length=40)


class PersonalSaveSelection(PersonalSelection):
    request_id: str = Field(min_length=1, max_length=64)


class PersonalRefill(PersonalSelection):
    count: int = Field(ge=1, le=8)


def personal_snapshot(b, u, db):
    budget = money(b.budget)
    ids = [e.dish_id for e in b.entries]
    check(len(set(ids)) == len(ids), "同一道菜请调整数量，不要重复添加")
    dishes = {d["id"]: d for d in menu(db)}
    entries = []
    for e in b.entries:
        d = dishes.get(e.dish_id)
        check(d, "菜品已不存在，请重新选择")
        check(
            eligible(d, (u.restrictions or []) + b.avoid),
            "菜品与当前忌口冲突，请移除或换菜",
        )
        entries.append(
            dict(
                dish_id=d["id"],
                name=d["name"],
                category=d["category"],
                price=d["price"],
                unit=d.get("unit", "份"),
                quantity=e.quantity,
                locked=e.locked,
            )
        )
    total = sum((e["price"] * e["quantity"] for e in entries))
    check(total <= budget, "组合超出总预算，请减少数量、换菜或提高预算")
    return dict(
        entries=entries,
        total=total,
        budget=budget,
        people=b.people,
        avoid=b.avoid,
        created_at=int(time.time()),
        consumed={},
    )


def personal_data(row):
    return dict(id=row.id, **row.snapshot)


@api.post("/personal-meals/refill")
def personal_refill(b: PersonalRefill, u=Me, db=DB):
    personal_snapshot(b, u, db)
    locked = {e.dish_id: e for e in b.entries if e.locked}
    check(len(locked) <= b.count, "锁定菜品多于目标菜品数")
    p = params(
        u,
        Combo(budget=b.budget, count=b.count, people=b.people, avoid=b.avoid),
        meal=True,
    )
    dishes = [
        dict(
            d, price=d["price"] * (locked[d["id"]].quantity if d["id"] in locked else 1)
        )
        for d in menu(db)
    ]
    result = generate(dishes, p, b.count, list(locked))
    check(result["plans"], "预算或忌口下无法补齐，请减少菜品数或调整预算")
    previous = {e.dish_id for e in b.entries}
    selected = next(
        (p for p in result["plans"] if {d["id"] for d in p["items"]} != previous),
        result["plans"][0],
    )
    entries = [
        locked[d["id"]] if d["id"] in locked else PersonalEntry(dish_id=d["id"])
        for d in selected["items"]
    ]
    return ok(
        personal_snapshot(
            PersonalSelection(
                entries=entries, budget=b.budget, people=b.people, avoid=b.avoid
            ),
            u,
            db,
        )
    )


@api.post("/personal-meals")
def personal_save(b: PersonalSaveSelection, u=Me, db=DB):
    existing = db.scalar(
        select(PersonalMeal).filter_by(user_id=u.id, request_id=b.request_id)
    )
    if existing:
        return ok(personal_data(existing))
    row = PersonalMeal(
        user_id=u.id, request_id=b.request_id, snapshot=personal_snapshot(b, u, db)
    )
    db.add(row)
    db.commit()
    return ok(personal_data(row))


@api.get("/personal-meals")
def personal_listing(u=Me, db=DB):
    return ok(
        [
            personal_data(r)
            for r in db.scalars(
                select(PersonalMeal)
                .filter_by(user_id=u.id)
                .order_by(PersonalMeal.id.desc())
            )
        ]
    )


@api.get("/personal-meals/{i}")
def personal_detail(i: int, u=Me, db=DB):
    return ok(personal_data(owned(db, PersonalMeal, i, u)))


@api.delete("/personal-meals/{i}")
def personal_delete(i: int, u=Me, db=DB):
    db.delete(owned(db, PersonalMeal, i, u))
    db.commit()
    return ok(i)


class PersonalEaten(BaseModel):
    dish_id: int
    grams: float = Field(gt=0, le=10000)


class PersonalConsume(BaseModel):
    record_date: date
    entries: list[PersonalEaten] = Field(min_length=1, max_length=8)


@api.post("/personal-meals/{i}/consume")
def personal_consume(i: int, b: PersonalConsume, u=Me, db=DB):
    row = owned(db, PersonalMeal, i, u)
    saved = row.snapshot
    ids = [e.dish_id for e in b.entries]
    check(len(ids) == len(set(ids)), "食用菜品不能重复")
    dishes = {e["dish_id"]: e for e in saved["entries"]}
    check(set(ids) <= set(dishes), "只能记录本餐单里的菜品")
    consumed = dict(saved.get("consumed", {}))
    results = []
    for e in b.entries:
        key = str(e.dish_id)
        if key in consumed:
            continue
        record = Record(user_id=u.id, request_id=f"personal-{i}-{e.dish_id}")
        fill(
            db,
            record,
            Meal(record_date=b.record_date, dish_id=e.dish_id, portion=e.grams),
            commit=False,
        )
        db.flush()
        consumed[key] = dict(
            record_id=record.id, grams=e.grams, record_date=b.record_date.isoformat()
        )
        results.append(record_data(record))
    row.snapshot = dict(saved, consumed=consumed)
    db.commit()
    return ok(dict(meal=personal_data(row), records=results))


from . import rooms, ocr, experience

app.include_router(api)

from pathlib import Path
import mimetypes
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse

mimetypes.add_type("image/svg+xml", ".svg")
site = Path(__file__).parent / "site"
app.mount("/ui", StaticFiles(directory=site))


@app.get("/", include_in_schema=False)
def homepage():
    return FileResponse(site / "index.html")
