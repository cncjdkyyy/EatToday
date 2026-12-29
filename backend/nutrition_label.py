"""从包装营养成分表 OCR 文字中提取每份/每 100 克营养数值。"""

import re

FIELDS = ("energy_kcal", "protein_g", "fat_g", "carbs_g")
NEXT_KEYWORD = r"能量|热量|卡路里|蛋白质|蛋白質|脂肪|碳水(?:化合物|化物)?|钠|项目"
NUMBER = r"(\d+(?:[.,]\d+)?)"
GRAM_UNIT = r"(?:克|g(?![a-z]))"
ENERGY_UNIT = r"(?:千\s*焦|kj|kcal|千\s*卡|大\s*卡)"
FULLWIDTH = "０１２３４５６７８９ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺａｂｃｄｅｆｇｈｉｊｋｌｍｎｏｐｑｒｓｔｕｖｗｘｙｚ"
ASCII = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
PUNCTUATION = {
    "．": ".",
    "，": ",",
    "％": "%",
    "：": ":",
    "（": "(",
    "）": ")",
    "／": "/",
    "　": " ",
    "\xa0": " ",
}


def normalize(text):
    """统一全角字母、数字和常见标点，保留换行供跨行识别。"""
    table = dict(zip(FULLWIDTH, ASCII)) | PUNCTUATION
    return (
        (text or "")
        .translate(str.maketrans(table))
        .replace("\r\n", "\n")
        .replace("\r", "\n")
    )


def _number(raw):
    return float(raw.replace(",", "."))


def _window(text, start, size=64):
    """取关键词后的短窗口，遇到下一个营养项目即停止，避免误读下一行。"""
    end = min(len(text), start + size)
    nxt = re.search(NEXT_KEYWORD, text[start:end], re.I)
    if nxt:
        end = start + nxt.start()
    return text[start:end]


def _extract(text, keyword, unit, skip=None):
    for match in re.finditer(keyword, text, re.I):
        if skip and skip(text, match):
            continue
        found = re.search(
            NUMBER + r"\s*(" + unit + r")", _window(text, match.end()), re.I
        )
        if found:
            value = _number(found[1])
            unit_text = re.sub(r"\s+", "", found[2]).lower()
            return value, unit_text
    return None, None


def _not_fat_subtype(text, match):
    before = text[max(0, match.start() - 4) : match.start()]
    after = text[match.end() : match.end() + 2]
    return any(
        word in before for word in ("饱和", "反式", "单不饱和", "多不饱和")
    ) or after.startswith("酸")


def _serving_grams(text):
    patterns = (
        r"(?:每\s*(?:份|袋|包|瓶|罐|盒|条|片|个)|一份)[^0-9]{0,16}"
        + NUMBER
        + r"\s*(?:克|g|ml|毫升)",
        r"净\s*含量\s*:?\s*" + NUMBER + r"\s*(?:克|g|ml|毫升)",
    )
    for pattern in patterns:
        found = re.search(pattern, text, re.I)
        if found:
            value = _number(found[1])
            if 0 < value <= 10000:
                return round(value, 1)
    return None


def parse_label(text):
    """返回包装标注基准、数值与识别完整的项目列表；数值保持包装原基准。"""
    text = normalize(text)
    values = {}
    energy_raw, energy_unit = _extract(text, r"能量|热量|卡路里", ENERGY_UNIT)
    energy_from_kj = energy_unit in ("千焦", "kj")
    if energy_raw is not None:
        values["energy_kcal"] = (
            round(energy_raw / 4.184, 1) if energy_from_kj else round(energy_raw, 1)
        )
    else:
        values["energy_kcal"] = None

    macros = (
        ("protein_g", r"蛋白质|蛋白質", None),
        ("fat_g", r"脂肪", _not_fat_subtype),
        ("carbs_g", r"碳水化合物|碳水化物|碳水", None),
    )
    for key, keyword, skip in macros:
        raw, _ = _extract(text, keyword, GRAM_UNIT, skip)
        values[key] = round(raw, 1) if raw is not None else None

    low = text.lower()
    if re.search(r"每\s*100\s*(?:克|g|毫升|ml)|per\s*100\s*(?:g|ml)", low):
        basis, inferred = "100g", False
    elif re.search(r"每\s*(?:份|袋|包|瓶|罐|盒|条|片|个)|per\s*serving", low):
        basis, inferred = "serving", False
    else:
        basis, inferred = "100g", True

    found = [key for key in FIELDS if values[key] is not None]
    return dict(
        basis=basis,
        serving_g=_serving_grams(text) if basis == "serving" else None,
        values=values,
        found=found,
        missing=[key for key in FIELDS if key not in found],
        energy_from_kj=energy_from_kj,
        basis_inferred=inferred,
    )
