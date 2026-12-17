import os, asyncio, re
from functools import lru_cache
from threading import Lock
from fastapi import UploadFile
from pydantic import BaseModel, Field
from .store import OCR, owned, menu
from .main import Me, DB, api, ok
from .rules import check, aliases

lock = Lock()


@lru_cache
def engine():
    from rapidocr import RapidOCR

    return RapidOCR()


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
    check(kind in ["ingredients", "menu", "dish"])
    data = await file.read(5000001)
    check(len(data) <= 5000000, "图片须小于5MB")
    lines = []
    if os.getenv("OCR_ENABLED", "1") == "1":
        try:
            lines = await asyncio.wait_for(asyncio.to_thread(read, data), 15)
        except Exception:
            pass
    r = OCR(user_id=u.id, data=dict(kind=kind, lines=lines, confirmed=False))
    db.add(r)
    db.commit()
    return ok(
        dict(
            id=r.id,
            **r.data,
            message="请核对文字" if lines else "识别不可用，请手动填写",
        )
    )


class Confirm(BaseModel):
    id: int | None = None
    text: str = Field(min_length=1, max_length=5000)


@api.post("/ocr/results/confirm")
def confirm(b: Confirm, u=Me, db=DB):
    r = owned(db, OCR, b.id, u) if b.id else OCR(user_id=u.id, data=dict(kind="manual"))
    text = b.text
    for alias, name in aliases.items():
        text = text.replace(alias, name)
    matches = [d for d in menu(db) if d["name"] in text]
    conflicts = [x for x in u.restrictions if x in text]
    prices = re.findall(r"([^\d\n￥]+)\s*￥?(\d+(?:\.\d{1,2})?)", text)
    r.data = dict(
        r.data, confirmed=True, text=b.text, conflicts=conflicts, prices=prices
    )
    db.add(r)
    db.commit()
    return ok(
        dict(id=r.id, items=matches, **r.data, warning="未命中不代表不含，请核对原料")
    )
