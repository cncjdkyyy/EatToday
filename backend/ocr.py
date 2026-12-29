"""本地 OCR 接口：用 RapidOCR 识别菜单/营养表照片，并交由营养标签解析器提取数值。"""

import os, asyncio, re
from functools import lru_cache
from threading import Lock
from fastapi import UploadFile
from pydantic import BaseModel, Field
from .store import OCR, owned, menu
from .main import Me, DB, api, ok
from .nutrition_label import parse_label
from .rules import check, aliases

lock = Lock()


@lru_cache
def engine():
    from rapidocr import RapidOCR

    return RapidOCR()


def warmup():
    """后台预加载 OCR 模型，避免首张图片把模型加载时间算进识别超时。"""
    try:
        with lock:
            engine()
        return True
    except Exception:
        return False


def read(data):
    from PIL import Image
    import io

    with Image.open(io.BytesIO(data)) as img:
        if img.width * img.height > 12000000:
            raise ValueError()
        img.verify()
    with lock:
        result = engine()(data)
    return [
        dict(text=t, confidence=float(c), review=c < 0.85)
        for t, c in zip(result.txts or [], result.scores or [])
    ]


@api.post("/ocr/{kind}")
async def scan(kind: str, file: UploadFile, u=Me, db=DB):
    check(kind in ["nutrition", "ingredients", "menu", "dish"])
    data = await file.read(5000001)
    check(len(data) <= 5000000, "图片须小于5MB")
    lines = []
    message = "识别不可用，请手动填写"
    if os.getenv("OCR_ENABLED", "1") == "1":
        try:
            timeout = float(os.getenv("OCR_TIMEOUT", "45"))
            lines = await asyncio.wait_for(asyncio.to_thread(read, data), timeout)
            message = (
                "请核对文字"
                if lines
                else "未识别到文字，请手动填写或换一张更清晰的图片"
            )
        except ModuleNotFoundError:
            message = "本机缺少OCR依赖，请先安装项目requirements.txt；仍可手动填写"
        except asyncio.TimeoutError:
            message = "OCR识别超时，请稍后重试、换一张较小的图片，或直接手动填写"
        except Exception:
            message = "OCR识别失败，请手动填写或换一张更清晰的图片"
    r = OCR(user_id=u.id, data=dict(kind=kind, lines=lines, confirmed=False))
    db.add(r)
    db.commit()
    return ok(
        dict(
            id=r.id,
            **r.data,
            message=message,
        )
    )


class Confirm(BaseModel):
    kind: str = "menu"
    id: int | None = None
    text: str = Field(min_length=1, max_length=5000)


@api.post("/ocr/results/confirm")
def confirm(b: Confirm, u=Me, db=DB):
    r = owned(db, OCR, b.id, u) if b.id else OCR(user_id=u.id, data=dict(kind="manual"))
    kind = r.data.get("kind") if b.id else b.kind
    check(
        kind in ("nutrition", "ingredients", "menu", "dish", "manual"), "请选择识别类型"
    )
    # 菜名保持原样。别名只用于核对配料，避免把麻辣豆腐改成麻辣大豆。
    banned = set(u.restrictions)
    hits = []
    for raw in sorted(set(aliases) | banned, key=lambda x: (-len(x), x)):
        key = aliases.get(raw, raw)
        if key in banned and raw in b.text and not any(raw in x["raw"] for x in hits):
            hits.append(dict(raw=raw, canonical=key))
    conflicts = {hit["canonical"] for hit in hits}
    items, entries = [], []
    dishes = menu(db)
    names = {d["name"] for d in dishes}
    if kind in ("menu", "dish", "manual"):
        for d in dishes:
            if d["name"] in b.text:
                blocked = sorted({aliases.get(x, x) for x in d["ingredients"]} & banned)
                conflicts.update(blocked)
                items.append(dict(d, conflicts=blocked))
        # 允许 OCR 将菜名和价格分成两行。
        lines = re.sub(
            r"\n[ \t]*(?=[￥¥]?\s*\d+(?:\.\d+)?\s*元?\s*(?:\n|$))", " ", b.text
        )
        for line in lines.splitlines():
            for part in re.split(r"[，,；;、]", line):
                part = part.strip()
                if not part:
                    continue
                m = re.fullmatch(r"(.+?)\s*[¥￥]?\s*(\d+(?:\.\d{1,2})?)\s*元?", part)
                name, price = (m[1].strip(), m[2]) if m else (part, None)
                entries.append(dict(name=name, price=price, matched=name in names))
    prices = [[x["name"], x["price"]] for x in entries if x["price"]]
    label = parse_label(b.text) if kind == "nutrition" else None
    warning = (
        "请对照包装核对识别数值，识别不全时可在下面手动补全。"
        if kind == "nutrition"
        else "未命中不代表不含，请核对原料"
    )
    r.data = dict(
        r.data,
        kind=kind,
        confirmed=True,
        text=b.text,
        conflicts=sorted(conflicts),
        hits=hits,
        prices=prices,
        entries=entries,
        nutrition=label,
    )
    db.add(r)
    db.commit()
    return ok(dict(id=r.id, items=items, **r.data, warning=warning))
