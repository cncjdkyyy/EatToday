"""演示用扩展菜库：读取课程模拟营养估算数据。"""

from pathlib import Path
from functools import lru_cache
import json


@lru_cache
def extras():
    return json.loads(
        (Path(__file__).parents[1] / "database/foods_extra.json").read_text("utf8")
    )


def metadata(dish):
    extra = next((x for x in extras() if x["name"] == dish["name"]), None)
    return (
        {k: extra[k] for k in ("scene", "unit", "sharing", "source")}
        if extra
        else dict(
            scene="聚餐分享",
            unit="份",
            sharing=True,
            source="课程模拟菜品，配料与价格请线下核对",
        )
    )
