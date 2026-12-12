#!/usr/bin/env python3
"""
Daily MOLIT (국토교통부 실거래가 OpenAPI) updater for 수도권 10억+ 비집합·비지분 상업업무용/토지 매매 DB.
Reads DATA_GO_KR_API_KEY from environment (via Pickle vault).
"""
import argparse
import datetime
import json
import os
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")
META_PATH = os.path.join(DATA_DIR, "meta.json")
EXCEL_OUT = os.path.abspath(os.path.join(ROOT, "..", "..", "downloads", "real_estate_db_수도권_10억이상_최신.xlsx"))

NRG_URL = "https://apis.data.go.kr/1613000/RTMSDataSvcNrgTrade/getRTMSDataSvcNrgTrade"
LAND_URL = "https://apis.data.go.kr/1613000/RTMSDataSvcLandTrade/getRTMSDataSvcLandTrade"


def fetch_xml(url: str, skey: str, lawd_cd: str, deal_ymd: str) -> list[dict]:
    items = []
    page = 1
    while True:
        q = f"{url}?serviceKey={skey}&LAWD_CD={lawd_cd}&DEAL_YMD={deal_ymd}&numOfRows=1000&pageNo={page}"
        req = urllib.request.Request(q, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=20) as r:
            txt = r.read().decode("utf-8", errors="replace")
        root = ET.fromstring(txt)
        rc = (root.findtext(".//resultCode") or "").strip()
        if rc not in ("00", "000", ""):
            raise RuntimeError(f"API error {rc}: {root.findtext('.//resultMsg')}")
        batch = root.findall(".//item")
        for el in batch:
            d = {c.tag: (c.text or "").strip() for c in el}
            items.append(d)
        total = int((root.findtext(".//totalCount") or "0").strip() or "0")
        if page * 1000 >= total or not batch:
            break
        page += 1
    return items


def parse_jibun(jibun: str) -> tuple[str, str, str]:
    j = (jibun or "").strip()
    is_san = "2" if j.startswith("산") else "1"
    j_clean = j[1:].strip() if j.startswith("산") else j
    parts = j_clean.split("-")
    bon = "".join(ch for ch in parts[0] if ch.isdigit())[:4].zfill(4)
    bu = "".join(ch for ch in (parts[1] if len(parts) > 1 else "") if ch.isdigit())[:4].zfill(4)
    return is_san, bon, bu


def parse_amount(val: str) -> int:
    digits = "".join(ch for ch in (val or "") if ch.isdigit())
    return int(digits) if digits else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--months", nargs="*", help="YYYYMM list (default: prev month + current month)")
    ap.add_argument("--export-excel", action="store_true", help="Always export Excel even if 0 new deals")
    args = ap.parse_args()

    key = os.environ.get("DATA_GO_KR_API_KEY", "").strip()
    if not key:
        print("ERROR: DATA_GO_KR_API_KEY env var is missing", file=sys.stderr)
        sys.exit(2)
    skey = urllib.parse.quote(key, safe="%")

    now = datetime.datetime.now()
    if args.months:
        months = args.months
    else:
        first_this = now.replace(day=1)
        prev = first_this - datetime.timedelta(days=1)
        months = sorted({prev.strftime("%Y%m"), now.strftime("%Y%m")})

    with open(META_PATH, "r", encoding="utf-8") as f:
        meta = json.load(f)

    # Build lookup (sgg_code, dong_name) -> dong_code
    dong_lookup = {}
    sgg_codes = []
    for sgg_row in meta["sgg"]:
        sg = sgg_row[0]
        sgg_codes.append(sg)
        for d_row in meta["dongs"].get(sg, []):
            d_code, d_name = d_row[0], d_row[1]
            dong_lookup[(sg, d_name)] = d_code
            # Also handle spaces in 읍면리
            dong_lookup[(sg, d_name.replace(" ", ""))] = d_code

    # Load existing deals by year
    deals_by_year: dict[int, list] = {}
    seen_keys = set()
    for yr in meta["years"]:
        p_file = os.path.join(DATA_DIR, f"deals_{yr}.json")
        if os.path.exists(p_file):
            with open(p_file, "r", encoding="utf-8") as f:
                arr = json.load(f)
        else:
            arr = []
        deals_by_year[yr] = arr
        for r in arr:
            seen_keys.add((r[0], r[2], r[3], r[7]))

    added = []
    errors = 0
    for ym in months:
        for sg in sgg_codes:
            for kind, url in (("nrg", NRG_URL), ("land", LAND_URL)):
                try:
                    items = fetch_xml(url, skey, sg, ym)
                except Exception as e:
                    errors += 1
                    continue
                for it in items:
                    if it.get("cdealType"):
                        continue
                    amt = parse_amount(it.get("dealAmount", ""))
                    if amt < 100000:
                        continue
                    btype = it.get("buildingType", "")
                    if "집합" in btype:
                        continue
                    if "지분" in btype or "지분" in it.get("shareDealingYn", "") or "지분" in it.get("dealingGbn", ""):
                        continue

                    umd = it.get("umdNm", "").strip()
                    dong_code = dong_lookup.get((sg, umd)) or dong_lookup.get((sg, umd.replace(" ", "")))
                    if not dong_code:
                        continue

                    jibun = it.get("jibun", "").strip()
                    if not jibun:
                        continue
                    is_san, bon, bu = parse_jibun(jibun)
                    pnu = f"{dong_code}{is_san}{bon}{bu}"

                    yr = int(it.get("dealYear") or ym[:4])
                    mo = int(it.get("dealMonth") or ym[4:])
                    dy = int(it.get("dealDay") or 1)
                    deal_date = f"{yr:04d}-{mo:02d}-{dy:02d}"

                    dedup_key = (dong_code, jibun, deal_date, amt)
                    if dedup_key in seen_keys:
                        continue
                    seen_keys.add(dedup_key)

                    if kind == "nrg":
                        k = "일반건물"
                        u = it.get("buildingUse", "")
                        yb = int(it.get("buildYear") or 0) if (it.get("buildYear") or "").isdigit() else 0
                        la = round(float(it.get("plottageAr") or 0), 1)
                        ba = round(float(it.get("buildingAr") or 0), 1) or None
                    else:
                        k = "토지"
                        u = ""
                        yb = 0
                        la = round(float(it.get("dealArea") or 0), 1)
                        ba = None

                    dt = it.get("dealingGbn", "")
                    bg = it.get("buyerGbn", "")
                    rec = [dong_code, pnu, jibun, deal_date, k, u, yb, amt, la, ba, dt, bg]
                    deals_by_year.setdefault(yr, []).append(rec)
                    added.append(rec)

    if added:
        for yr, arr in deals_by_year.items():
            if yr not in meta["years"]:
                meta["years"].append(yr)
            arr.sort(key=lambda r: r[3])
            p_file = os.path.join(DATA_DIR, f"deals_{yr}.json")
            with open(p_file, "w", encoding="utf-8") as f:
                json.dump(arr, f, ensure_ascii=False, separators=(",", ":"))
            meta["counts"][str(yr)] = len(arr)

        meta["years"] = sorted(meta["years"])
        meta["totalDeals"] = sum(len(v) for v in deals_by_year.values())
        all_dates = [r[3] for arr in deals_by_year.values() for r in arr]
        max_date = max(all_dates) if all_dates else "2026-11-30"
        meta["meta"]["period"] = f"2022-01 ~ {max_date[:7]}"
        with open(META_PATH, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))

    if added or args.export_excel:
        try:
            import openpyxl
            wb = openpyxl.Workbook(write_only=True)
            ws = wb.create_sheet("수도권_실거래_10억이상")
            ws.append(["법정동코드", "PNU", "지번", "계약일", "유형", "주용도", "건축년도", "거래금액(만원)", "대지면적(㎡)", "연면적(㎡)", "거래유형", "매수주체"])
            for yr in sorted(deals_by_year.keys()):
                for r in deals_by_year[yr]:
                    ws.append(r)
            os.makedirs(os.path.dirname(EXCEL_OUT), exist_ok=True)
            wb.save(EXCEL_OUT)
        except Exception as e:
            print("EXCEL_WARN:", e, file=sys.stderr)

    print(json.dumps({
        "months": months,
        "added": len(added),
        "totalDeals": meta["totalDeals"],
        "period": meta["meta"]["period"],
        "errors": errors,
        "excel": EXCEL_OUT if (added or args.export_excel) else None
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
