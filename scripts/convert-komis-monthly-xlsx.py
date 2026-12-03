"""
월간 KOMIS xlsx → JSON 변환.
일간 convert-komis-xlsx.py와 같은 factor 적용. 날짜만 'YYYY-MM-01' 형식.

2026-12-03 박현오이사 1차 수정안 Phase C.
"""

import json
import sys
import warnings
from pathlib import Path

import openpyxl

warnings.filterwarnings("ignore")

HERE = Path(__file__).parent
TMP_DIR = HERE.parent / "tmp" / "komis-monthly"
DATA_DIR = HERE / "data"

# 일간과 동일한 심볼별 factor
# (raw × factor = USD/kg)
SYMBOLS = {
    # Li: Carbonate USD/MT (2026-12-03 2차 수정)
    "li":    0.001,
    "co":    0.001,
    "ni":    0.001,
    "cu":    0.001,
    "al":    0.001,
    "sn":    0.001,
    "zn":    0.001,
    "pb":    0.001,
    "mo":    0.001,
    "w_wc":  1.0,
    "w_wo3": 0.001,
    "au":    32.1507,
    "ag":    32.1507,
    "pd":    32.1507,
    "mg":    0.001,
    "ti":    0.001,
    "in":    1.0,
}


def convert_one(xlsx_path: Path, symbol: str, factor: float) -> int:
    wb = openpyxl.load_workbook(xlsx_path, data_only=True)
    ws = wb["RsrcPrice"]

    rows = []
    for row in ws.iter_rows(min_row=4, values_only=True):
        if not row[0] or row[1] is None:
            continue
        # 월간 xlsx의 '기준일' 칸은 'YYYYMM' 또는 'YYYY-MM' 형식일 수 있음
        s = str(row[0]).replace("-", "").replace(".", "")
        if len(s) < 6:
            continue
        iso = f"{s[:4]}-{s[4:6]}-01"  # 월간은 1일로 통일
        try:
            raw = float(row[1])
        except (ValueError, TypeError):
            continue
        usd_per_kg = round(raw * factor, 6)
        rows.append([iso, usd_per_kg, raw])

    rows.sort(key=lambda r: r[0])

    out_path = DATA_DIR / f"{symbol}-komis-monthly.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, indent=0)
    return len(rows)


def main() -> int:
    if not TMP_DIR.exists():
        print(f"입력 폴더 없음: {TMP_DIR}", file=sys.stderr)
        return 1

    success = 0
    failures = []
    for symbol, factor in SYMBOLS.items():
        xlsx = TMP_DIR / f"{symbol}.xlsx"
        if not xlsx.exists():
            print(f"⚠ {symbol}: xlsx 없음")
            failures.append(symbol)
            continue
        try:
            n = convert_one(xlsx, symbol, factor)
            print(f"  {symbol}: {n}행 (월간)")
            success += 1
        except Exception as e:
            print(f"✗ {symbol} 변환 실패: {e}", file=sys.stderr)
            failures.append(symbol)

    print(f"\n결과: {success}/{len(SYMBOLS)} 성공")
    if failures:
        print(f"실패: {', '.join(failures)}")
    return 0 if success > 0 else 1


if __name__ == "__main__":
    sys.exit(main())
