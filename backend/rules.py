"""推荐与组餐规则：忌口过滤、菜品打分、荤素搭配约束和组合搜索。"""

import os, random, math
from collections import Counter
from decimal import Decimal
from itertools import combinations, islice
from pathlib import Path
from fastapi import HTTPException
from .nutrition import table as nutrition_table


def check(ok, msg="参数不正确", status=400):
    if not ok:
        raise HTTPException(status, msg)


def money(v, allow_zero=False):
    try:
        n = Decimal(str(v))
        check(
            n.is_finite()
            and 0 <= n < 100000000
            and n * 100 == int(n * 100)
            and (n or allow_zero)
        )
        return int(n * 100)
    except (ValueError, ArithmeticError):
        raise HTTPException(400, "金额须为正数，最多两位小数")


aliases = {
    "落花生": "花生",
    "花生仁": "花生",
    "花生油": "花生",
    "黄豆": "大豆",
    "豆腐": "大豆",
    "牛乳": "牛奶",
    "乳粉": "牛奶",
    "面粉": "小麦",
    "鸡蛋清": "鸡蛋",
}


def canonical(x):
    return aliases.get(x.strip(), x.strip())


def seed():
    rows = []
    for line in (
        (Path(__file__).parents[1] / "database/menu.txt").read_text("utf8").splitlines()
    ):
        if line.startswith("#"):
            continue
        if line.startswith("@"):
            category, cuisine, taste = line[1:].split()
            continue
        name, price, ingredients = line.split()
        rows.append(
            dict(
                id=len(rows) + 1,
                name=name,
                price=money(price),
                category=category,
                cuisine=cuisine,
                taste=taste,
                ingredients=[] if ingredients == "?" else ingredients.split(","),
                nutrition=nutrition_table().get(name),
            )
        )
    return rows


def eligible(d, banned):
    parts = {canonical(x) for x in d["ingredients"]}
    return not banned or bool(parts and not parts.intersection(map(canonical, banned)))


def configured_weights(name, default):
    values = tuple(map(float, os.getenv(name, default).split(",")))
    if (
        len(values) != 4
        or not all(math.isfinite(x) and x >= 0 for x in values)
        or not math.isclose(sum(values), 1)
    ):
        raise ValueError(f"{name} must contain four non-negative weights summing to 1")
    return values


weights = configured_weights("SCORE_WEIGHTS", "0.35,0.25,0.20,0.20")
plan_weights = configured_weights("PLAN_SCORE_WEIGHTS", "0.35,0.30,0.25,0.10")


def rank(menu, p):
    out = []
    unlimited = p.get("unlimited", False)
    for d in menu:
        in_budget = unlimited or p.get("min", 0) <= d["price"] <= p["budget"]
        if not in_budget or not eligible(d, p.get("avoid", [])):
            continue
        profiles = p.get("member_preferences") or [p]
        matches = [
            sum(d[field] in profile.get(key, []) for profile in profiles)
            / len(profiles)
            for field, key in [("taste", "taste"), ("cuisine", "cuisine")]
        ] + [
            1,
            sum(d["category"] in profile.get("goal", []) for profile in profiles)
            / len(profiles),
        ]
        # 预算项只在评分中保留固定权重，不写入推荐理由（价格不对用户展示）
        why = [
            d["taste"] + "口味",
            d["cuisine"] + "菜系",
            None,
            d["category"] + "目标",
        ]
        score = sum(match * w for match, w in zip(matches, weights))
        hits = sorted(
            [
                (match * w, r)
                for match, w, r in zip(matches, weights, why)
                if match and r
            ],
            reverse=True,
        )
        reason = " · ".join(r for _, r in hits[:2]) or "综合推荐"
        bias = (p.get("feedback") or {}).get(d["id"], 0)
        if bias:
            score = max(0.0, min(1.0, score + 0.35 * bias))
            reason += " · 成员喜欢" if bias > 0 else " · 成员反对"
        if not d["ingredients"]:
            reason += " · 食材待核对"
        out.append(dict(d, score=round(score, 3), reason=reason))
    return sorted(out, key=lambda d: -d["score"])


CATEGORY_ORDER = ("荤菜", "素菜", "汤羹", "主食", "凉菜", "甜品")


def meal_composition(count):
    """按菜品数量给出荤素/汤羹的硬性搭配要求；用户喜好只用于给合法方案排序。"""
    if count <= 1:
        return {"min": {}, "max": {}}
    minimum = {"荤菜": 1, "素菜": max(1, (count + 1) // 3)}
    if count >= 3:
        minimum["汤羹"] = 1
    return {"min": minimum, "max": {"荤菜": max(1, count // 2)}}


def _within_composition(items, limits):
    cats = Counter(x["category"] for x in items)
    return all(cats[c] >= n for c, n in limits["min"].items()) and all(
        cats[c] <= n for c, n in limits["max"].items()
    )


def _complete_group(base, pool, count, limits, key, budget):
    cats = Counter(x["category"] for x in base)
    if len(base) > count or any(cats[c] > n for c, n in limits["max"].items()):
        return None
    # 先为每类必需但还缺少的菜品预留位置，再考虑加其他菜。
    missing = sum(max(0, n - cats[c]) for c, n in limits["min"].items())
    if len(base) + missing > count:
        return None
    group = []
    remaining = list(pool)

    def can_take(d):
        return (
            d["category"] not in limits["max"]
            or cats[d["category"]] < limits["max"][d["category"]]
        )

    for cat, need in limits["min"].items():
        need -= cats[cat]
        if need <= 0:
            continue
        opts = sorted([d for d in remaining if d["category"] == cat], key=key)
        if cat in limits["max"]:
            opts = opts[: max(0, limits["max"][cat] - cats[cat])]
        if len(opts) < need:
            return None
        for d in opts[:need]:
            group.append(d)
            cats[cat] += 1
            remaining.remove(d)
    while len(base) + len(group) < count:
        opts = [d for d in remaining if can_take(d)]
        if not opts:
            return None
        d = min(opts, key=key)
        group.append(d)
        cats[d["category"]] += 1
        remaining.remove(d)
    if sum(x["price"] for x in base + group) > budget:
        return None
    return group


def minimum_cost(menu, p, count, required=()):
    """计算满足搭配要求的最低总价（单位：分），用于判断预算是否足够。"""
    required = set(required)
    allowed = [d for d in menu if eligible(d, p.get("avoid", []))]
    fixed = [d for d in allowed if d["id"] in required]
    if len(fixed) != len(required):
        return None
    rest = [d for d in allowed if d["id"] not in required]
    limits = meal_composition(count) if p.get("composition") else {"min": {}, "max": {}}
    # 各菜品类别互不重叠：先按最低数量补最便宜的菜，再按价格顺序填满剩余位置，
    # 同时不超过各类别的数量上限。
    extra = _complete_group(
        fixed, rest, count, limits, lambda d: (d["price"], d["id"]), math.inf
    )
    return None if extra is None else sum(d["price"] for d in fixed + extra)


def candidates(menu, p, count, required=(), limit=None):
    """先检查必选菜是否可行，再返回所有符合条件的候选菜品供前端分页浏览。"""
    pool = rank(menu, dict(p, min=0))
    required = set(required)
    fixed = [d for d in pool if d["id"] in required]
    rest = [d for d in pool if d["id"] not in required]
    if len(fixed) != len(required) or len(fixed) > count:
        return []
    limits = meal_composition(count) if p.get("composition") else {"min": {}, "max": {}}
    price_key = lambda d: (d["price"], d["id"])
    if _complete_group(fixed, rest, count, limits, price_key, p["budget"]) is None:
        return []
    # 候选浏览应暴露菜库中所有符合条件的菜；合法组合检查仍由 generate()/room_plans 完成。
    # 之前在这里截断，导致每次更新条件后都只看到同一批旧的 80 道菜。
    picked = fixed + rest
    if len(picked) < count:
        return []
    if not limit or len(picked) <= limit:
        picked.sort(key=lambda d: (d["id"] not in required, -d["score"]))
        return picked
    # 保留类别的多样性，确保每一页候选菜都能支持均衡搭配。
    chosen = list(fixed)
    buckets = {}
    for d in sorted(rest, key=lambda d: (-d["score"], d["price"], d["id"])):
        buckets.setdefault(d["category"], []).append(d)
    order = [c for c in CATEGORY_ORDER if c in buckets] + [
        c for c in buckets if c not in CATEGORY_ORDER
    ]
    while len(chosen) < limit:
        added = False
        for cat in order:
            if buckets.get(cat) and len(chosen) < limit:
                chosen.append(buckets[cat].pop(0))
                added = True
        if not added:
            break
    return chosen


def plan(items, budget):
    total = sum(x["price"] for x in items)
    check(total <= budget, "超出预算")
    return dict(
        items=items,
        total=total,
        balance=budget - total,
        categories=sorted(set(x["category"] for x in items)),
        review=[x["name"] for x in items if not x["ingredients"]],
    )


def generate(menu, p, count, required=(), exclude=()):
    """搜索满足预算、忌口、必选菜和搭配要求的组合，并按权重返回得分最高的三套方案。"""
    pool = rank(menu, dict(p, min=0))
    # 即使达到搜索上限，也保证把最便宜的可行组合纳入比较。
    exclude = set(exclude)
    required = set(required)
    fixed = [d for d in pool if d["id"] in required]
    check(len(fixed) == len(required) <= count, "申请的菜品不符合条件")
    rest = [d for d in pool if d not in fixed]
    k = count - len(fixed)
    cheapest = sorted(rest, key=lambda d: d["price"])
    limit = int(os.getenv("SEARCH_LIMIT", "3000"))
    limits = meal_composition(count) if p.get("composition") else None
    found = {}

    def consider(group):
        items = fixed + list(group)
        if len(items) != count:
            return
        if limits and not _within_composition(items, limits):
            return
        cost = sum(d["price"] for d in items)
        if cost > p["budget"]:
            return
        key = tuple(sorted(x["id"] for x in items))
        diversity = len(set(x["category"] for x in items)) / count
        found[key] = (
            plan_weights[0] * cost / p["budget"]
            + plan_weights[1] * sum(x["score"] for x in items) / count
            + plan_weights[2] * diversity
            + plan_weights[3] * sum(bool(d["ingredients"]) for d in items) / count,
            items,
        )

    if len(rest) >= k:
        consider(cheapest[:k])
        if k:
            for d in cheapest[k:]:
                consider(cheapest[: k - 1] + [d])
        if limits:
            for key in (
                lambda d: (d["price"], d["id"]),
                lambda d: (-d["score"], d["price"], d["id"]),
            ):
                group = _complete_group(fixed, rest, count, limits, key, p["budget"])
                if group is not None:
                    consider(group)
    # 枚举前先按类别交错排列，避免前面的菜品类别过于集中。
    groups = {}
    for d in rest:
        groups.setdefault(d["category"], []).append(d)
    exploration = p.get("exploration_seed")
    rng = random.Random(exploration) if exploration is not None else None
    if rng:
        # 搜索时保留所有符合条件的菜，包括菜库中编号靠后的菜。
        for bucket in groups.values():
            rng.shuffle(bucket)
            bucket.sort(key=lambda d: -d["score"])
        if k and len(rest) >= k:
            for _ in range(min(limit, 1500)):
                consider(rng.sample(rest, k))
        if limits:
            for _ in range(60):
                priorities = {d["id"]: rng.random() for d in rest}
                group = _complete_group(
                    fixed,
                    rest,
                    count,
                    limits,
                    lambda d: priorities[d["id"]],
                    p["budget"],
                )
                if group is not None:
                    consider(group)
    ordered = [g[i] for i in range(len(rest)) for g in groups.values() if i < len(g)]
    truncated = False
    for i, group in enumerate(islice(combinations(ordered, k), limit + 1)):
        if i == limit:
            truncated = True
            break
        consider(group)
    candidates = [
        (score, items) for key, (score, items) in found.items() if key not in exclude
    ]
    if rng:
        # 只打乱同分组合的先后顺序，不改变评分权重。
        rng.shuffle(candidates)
    best = sorted(candidates, key=lambda x: -x[0])[:3]
    return dict(
        plans=[
            dict(plan(items, p["budget"]), id=i + 1, score=round(score, 6))
            for i, (score, items) in enumerate(best)
        ],
        truncated=truncated,
        message=""
        if best
        else (
            "没有更多其他组合了"
            if found
            else (
                "没有同时满足预算、荤素/汤搭配和忌口的组合，请调整预算、菜品数或反馈"
                if limits
                else "无可行组合，请提高预算或减少菜品数"
            )
        ),
    )


def random_one(items):
    check(items, "无符合预算和忌口的菜品，请调整条件")
    return random.choice(items)
