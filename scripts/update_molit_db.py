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
import threading
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")
META_PATH = os.path.join(DATA_DIR, "meta.json")
EXCEL_OUT = os.path.abspath(os.path.join(ROOT, "..", "..", "downloads", "real_estate_db_수도권_10억이상_최신.xlsx"))

NRG_URL = "https://apis.data.go.kr/1613000/RTMSDataSvcNrgTrade/getRTMSDataSvcNrgTrade"
LAND_URL = "https://apis.data.go.kr/1613000/RTMSDataSvcLandTrade/getRTMSDataSvcLandTrade"
BLDG_URL = "https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo"

PNU_GEO_PATH = os.path.join(DATA_DIR, "pnu_geo.json")
RESOLVE_CACHE_PATH = os.path.join(ROOT, "scripts", "masked_resolve_cache.json")
RESOLVE_RETRY_DAYS = 7      # 미매칭/다수후보는 7일 뒤에 다시 시도
RESOLVE_MAX_SCAN_PAGES = 45  # 지번 범위 스캔 상한(페이지)
RESOLVE_ROWS = 100
RESOLVE_WORKERS = 4         # 건축HUB 조회 병렬 수(일 호출 수를 낮게 유지)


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


def make_pnu(dong_code: str, jibun: str) -> str:
    """마스킹된 지번('7**')은 PNU를 만들 수 없으므로 빈 문자열(가짜 필지번호 금지)."""
    if not dong_code or not jibun or "*" in jibun:
        return ""
    is_san, bon, bu = parse_jibun(jibun)
    return f"{dong_code}{is_san}{bon}{bu}"


def parse_amount(val: str) -> int:
    digits = "".join(ch for ch in (val or "") if ch.isdigit())
    return int(digits) if digits else 0


# ---------------------------------------------------------- 건축HUB 지번 역추적
def _area(v) -> float:
    try:
        return float(str(v).replace(",", "") or 0)
    except (TypeError, ValueError):
        return 0.0


def parse_mask_jibun(jibun: str):
    """마스킹 지번('1*', '6**', '1***') → (산 여부, 본번 lo, 본번 hi). 마스킹이 아니면 None."""
    j = (jibun or "").strip()
    if "*" not in j:
        return None
    san = j.startswith("산")
    s = j[1:].strip() if san else j
    prefix = s.split("*", 1)[0]
    stars = s.count("*")
    if prefix and not prefix.isdigit():
        return None
    base = prefix or "0"
    lo = int(base + "0" * stars)
    hi = int(base + "9" * stars) if stars else lo
    return san, lo, hi


def parcel_to_jibun(san: bool, bun: str, ji: str) -> str:
    b, j = int(bun), int(ji)
    s = str(b) if j == 0 else f"{b}-{j}"
    return f"산 {s}" if san else s


def parcel_to_pnu(dong_code: str, san: bool, bun: str, ji: str) -> str:
    return f"{dong_code}{'2' if san else '1'}{int(bun):04d}{int(ji):04d}"


def _bun_int(x) -> int:
    try:
        return int(str(x.get("bun") or "0"))
    except ValueError:
        return -1


class BldgHub:
    """건축HUB 표제부(getBrTitleInfo) 페이지 조회. 한 실행 안에서 페이지를 재사용한다."""

    def __init__(self, skey: str):
        self.skey = skey
        self.calls = 0
        self._lock = threading.Lock()
        self._pages = {}

    def page(self, sigungu: str, bjdong: str, plat: str, p: int):
        k = (sigungu, bjdong, plat, p)
        with self._lock:
            if k in self._pages:
                return self._pages[k]
        q = (f"{BLDG_URL}?serviceKey={self.skey}&sigunguCd={sigungu}&bjdongCd={bjdong}"
             f"&platGbCd={plat}&numOfRows={RESOLVE_ROWS}&pageNo={p}&_type=json")
        req = urllib.request.Request(q, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=25) as r:
            raw = r.read().decode("utf-8", errors="replace")
        try:
            d = json.loads(raw)
        except json.JSONDecodeError:
            raise RuntimeError("건축HUB 응답이 JSON이 아님(키 승인/트래픽 확인)")
        resp = d.get("response") or {}
        hdr = resp.get("header") or {}
        code = str(hdr.get("resultCode") or "")
        if code not in ("", "0", "00", "000"):
            raise RuntimeError(f"건축HUB {code} {hdr.get('resultMsg')}")
        body = resp.get("body") or {}
        total = int(str(body.get("totalCount") or "0"))
        items = body.get("items")
        if isinstance(items, dict):
            it = items.get("item") or []
            if isinstance(it, dict):
                it = [it]
        else:
            it = []
        with self._lock:
            self.calls += 1
            self._pages[k] = (total, it)
        return total, it


def scan_bun_range(hub: BldgHub, dong_code: str, san: bool, lo: int, hi: int):
    """해당 법정동에서 bun 이 lo~hi 인 표제부 행을 모은다(이진 탐색 시작 페이지)."""
    sigungu, bjdong = dong_code[:5], dong_code[5:10]
    plat = "1" if san else "0"
    total, first = hub.page(sigungu, bjdong, plat, 1)
    if total <= 0 or not first:
        return [], False
    pages = (total + RESOLVE_ROWS - 1) // RESOLVE_ROWS
    left, right = 1, pages
    while left < right:
        mid = (left + right) // 2
        _, it = hub.page(sigungu, bjdong, plat, mid)
        if not it or _bun_int(it[-1]) < lo:
            left = mid + 1
        else:
            right = mid
    out, scanned, p = [], 0, left
    truncated = False
    while p <= pages:
        if scanned >= RESOLVE_MAX_SCAN_PAGES:
            truncated = True
            break
        _, it = hub.page(sigungu, bjdong, plat, p)
        scanned += 1
        if not it:
            break
        stop = False
        for x in it:
            b = _bun_int(x)
            if b > hi:
                stop = True
                break
            if b >= lo:
                out.append(x)
        if stop:
            break
        p += 1
    return out, truncated


def pick_parcel(items, la: float, ba: float, yb: int):
    """검증된 역추적 규칙으로 후보를 추린다. 1필지로 유일할 때만 ((bun, ji), 1)을 돌려준다.

    조건(모두 필수):
    - |연면적(totArea) − 거래 연면적| ≤ 5㎡ (거래 연면적이 있을 때)
    - |사용승인연도 − 건축년도| ≤ 1 (양쪽 값이 있을 때)
    - |대지면적(platArea) − 거래 대지면적| ≤ 5㎡ (거래 대지면적(la)과 표제부 platArea가
      모두 0보다 클 때). 크게 어긋나면 연면적만 같은 다른 필지일 수 있으므로
      추측으로 1:1 확정하지 않고 마스킹 상태로 남긴다.
    - platArea가 0인 구형 대장은 대지면적 비교가 불가능하므로 연면적·준공연도만으로 판정.
    """
    cand = []
    for x in items:
        if ba and abs(_area(x.get("totArea")) - ba) > 5.0:
            continue
        iyb = str(x.get("useAprDay") or "")[:4]
        if yb and iyb.isdigit() and abs(int(iyb) - yb) > 1:
            continue
        plat = _area(x.get("platArea"))
        if la and plat > 0 and abs(plat - la) > 5.0:
            continue  # 대지면적이 5㎡ 초과로 다르면 다른 필지로 본다(1:1 확정 금지)
        cand.append(x)
    parcels = {}
    for x in cand:
        parcels.setdefault((str(x.get("bun") or ""), str(x.get("ji") or "")), []).append(x)
    if len(parcels) != 1:
        return None, len(parcels)
    return next(iter(parcels)), 1


def _load_json(path, default):
    if not os.path.exists(path):
        return default
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError):
        return default


def _save_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


def dong_center_map(meta) -> dict:
    out = {}
    for _sgg, rows in (meta.get("dongs") or {}).items():
        for d in rows:
            if len(d) >= 5 and d[3] and d[4]:
                out.setdefault(d[0], (float(d[3]), float(d[4])))
    return out


def resolve_masked_buildings(deals_by_year, meta, skey, force=False, log=None):
    """마스킹 지번 일반건물을 건축HUB 표제부로 역추적해 지번·PNU·좌표를 채운다.

    1:1로 유일하게 확정된 건만 채우고, 다수 후보/미매칭은 마스킹 그대로 둔다.
    """
    stats = {"checked": 0, "resolved": 0, "miss": 0, "multi": 0,
             "errors": 0, "cached": 0, "api_calls": 0, "changed_years": []}
    targets = [(yr, rec) for yr, arr in deals_by_year.items() for rec in arr
               if rec[4] == "일반건물" and "*" in (rec[2] or "")]
    if not targets:
        return stats

    cache = _load_json(RESOLVE_CACHE_PATH, {})
    geo = _load_json(PNU_GEO_PATH, {})
    dongs = dong_center_map(meta)
    hub = BldgHub(skey)
    today = datetime.date.today()
    changed, geo_changed = set(), False

    def plan(yr, rec):
        dong_code = rec[0]
        jibun = rec[2] or ""
        mask = parse_mask_jibun(jibun)
        if not mask:
            return None
        yb = int(rec[6] or 0)
        la, ba = _area(rec[8]), _area(rec[9])
        ckey = f"{dong_code}|{jibun}|{la}|{ba}|{yb}"
        cached = cache.get(ckey)
        if cached and not force and cached.get("r") != "hit":
            try:
                age = (today - datetime.date.fromisoformat(str(cached.get("at")))).days
            except ValueError:
                age = RESOLVE_RETRY_DAYS
            if age < RESOLVE_RETRY_DAYS:
                return {"state": "cached"}
        return {"state": "todo", "yr": yr, "rec": rec, "dong_code": dong_code,
                "jibun": jibun, "yb": yb, "la": la, "ba": ba, "ckey": ckey, "mask": mask}

    def work(task):
        san, lo, hi = task["mask"]
        try:
            items, truncated = scan_bun_range(hub, task["dong_code"], san, lo, hi)
        except Exception as e:  # noqa: BLE001 - 한 건 실패가 전체 업데이트를 막지 않게
            return dict(task, state="error", err=str(e))
        if truncated:
            # 범위가 스캔 상한을 넘으면 부분 결과로 1:1 판정하지 않는다(오탐 방지)
            return dict(task, state="multi", n=2)
        parcel, n = pick_parcel(items, task["la"], task["ba"], task["yb"])
        if parcel:
            return dict(task, state="hit", parcel=parcel)
        return dict(task, state="multi" if n > 1 else "miss", n=n)

    planned = [t for t in (plan(yr, rec) for yr, rec in targets) if t]
    stats["cached"] = sum(1 for t in planned if t["state"] == "cached")
    todo = [t for t in planned if t["state"] == "todo"]
    stats["checked"] = len(todo)
    results = []
    if todo:
        with ThreadPoolExecutor(max_workers=RESOLVE_WORKERS) as ex:
            results = list(ex.map(work, todo))

    for res in results:
        ckey, dong_code, jibun = res["ckey"], res["dong_code"], res["jibun"]
        if res["state"] == "error":
            stats["errors"] += 1
            if log:
                log(f"RESOLVE_ERROR {dong_code} {jibun}: {res.get('err')}")
            continue
        if res["state"] != "hit":
            n = res.get("n") or 0
            cache[ckey] = {"r": "multi" if n > 1 else "miss", "n": n, "at": today.isoformat()}
            stats["multi" if n > 1 else "miss"] += 1
            continue
        bun, ji = res["parcel"]
        san = res["mask"][0]
        new_jibun = parcel_to_jibun(san, bun, ji)
        new_pnu = parcel_to_pnu(dong_code, san, bun, ji)
        rec = res["rec"]
        rec[1], rec[2] = new_pnu, new_jibun
        if new_pnu not in geo or (geo[new_pnu] or [None, None, ""])[2] == "dong_center":
            center = dongs.get(dong_code)
            if center:
                geo[new_pnu] = [round(center[0], 6), round(center[1], 6), "dong_center"]
                geo_changed = True
        cache.pop(ckey, None)  # 확정된 건은 다시 조회할 필요가 없다
        stats["resolved"] += 1
        changed.add(res["yr"])
        if log:
            log(f"RESOLVED {dong_code} {jibun} -> {new_jibun} ({new_pnu})")

    if changed:
        for yr in changed:
            arr = deals_by_year[yr]
            arr.sort(key=lambda r: r[3])
            _save_json(os.path.join(DATA_DIR, f"deals_{yr}.json"), arr)
    if geo_changed:
        _save_json(PNU_GEO_PATH, geo)
    if len(cache) > 1000:
        keep = sorted(cache.items(), key=lambda kv: str(kv[1].get("at")), reverse=True)[:1000]
        cache = dict(keep)
    _save_json(RESOLVE_CACHE_PATH, cache)

    stats["api_calls"] = hub.calls
    stats["changed_years"] = sorted(changed)
    return stats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--months", nargs="*", help="YYYYMM list (default: prev month + current month)")
    ap.add_argument("--export-excel", action="store_true", help="Always export Excel even if 0 new deals")
    ap.add_argument("--export-only", action="store_true", help="API 수집 없이 엑셀·메타만 재생성")
    ap.add_argument("--resolve-masked", action="store_true",
                    help="마스킹 지번 역추적 강제 실행(미매칭 캐시 무시)")
    args = ap.parse_args()

    key = os.environ.get("DATA_GO_KR_API_KEY", "").strip()
    if not key and (not args.export_only or args.resolve_masked):
        print("ERROR: DATA_GO_KR_API_KEY env var is missing", file=sys.stderr)
        sys.exit(2)
    skey = urllib.parse.quote(key, safe="%") if key else ""

    now = datetime.datetime.now()
    if args.export_only:
        months = []
    elif args.months:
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
    LAND_OK = ("대", "공장용지", "창고용지", "잡종지")  # 사업용 토지만(기존 DB 기준)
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
                    pnu = make_pnu(dong_code, jibun)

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
                        if (it.get("jimok") or "").strip() not in LAND_OK:
                            continue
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

    resolve_stats = None
    if (not args.export_only) or args.resolve_masked:
        try:
            resolve_stats = resolve_masked_buildings(
                deals_by_year, meta, skey, force=args.resolve_masked,
                log=lambda m: print(m, file=sys.stderr))
        except Exception as e:  # noqa: BLE001 - 역추적 실패해도 수집 결과는 저장
            print(f"RESOLVE_WARN: {e}", file=sys.stderr)
            resolve_stats = None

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

    # 2006~2021 장기 이력(시장분석 전용) 메타 동기화
    hist_sum_path = os.path.join(DATA_DIR, "history", "summary.json")
    hist_by_year = {}
    if os.path.exists(hist_sum_path):
        try:
            with open(hist_sum_path, "r", encoding="utf-8") as f:
                hs = json.load(f)
            for y in hs.get("years", []):
                hp = os.path.join(DATA_DIR, "history", f"deals_{y}.json")
                if os.path.exists(hp):
                    with open(hp, "r", encoding="utf-8") as f:
                        hist_by_year[y] = json.load(f)
            if hs.get("years"):
                meta["meta"]["history"] = {
                    "period": f"{hs['years'][0]}-01 ~ {hs['years'][-1]}-12",
                    "count": hs.get("total", 0),
                    "years": hs["years"],
                    "note": "국토부 실거래가 공개시스템 대량 다운로드(지번 일부 마스킹 → PNU 없음) · 시장분석 전용",
                }
                with open(META_PATH, "w", encoding="utf-8") as f:
                    json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
        except Exception as e:
            print("HISTORY_WARN:", e, file=sys.stderr)

    resolved_now = bool(resolve_stats and resolve_stats.get("resolved"))
    if added or args.export_excel or args.export_only or resolved_now:
        try:
            import openpyxl
            wb = openpyxl.Workbook(write_only=True)
            ws = wb.create_sheet("수도권_실거래_10억이상")
            ws.append(["법정동코드", "PNU", "지번", "계약일", "유형", "주용도", "건축년도", "거래금액(만원)", "대지면적(㎡)", "연면적(㎡)", "거래유형", "매수주체", "지번공개"])
            for yr in sorted(list(hist_by_year.keys()) + list(deals_by_year.keys())):
                src = hist_by_year.get(yr) or deals_by_year.get(yr) or []
                for r in src:
                    ws.append(list(r) + (["일부(법정동 단위)"] if ("*" in str(r[2])) else ["전체"]))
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
        "resolved_jibun": (resolve_stats or {}).get("resolved", 0),
        "resolve": resolve_stats,
        "excel": EXCEL_OUT if (added or args.export_excel or args.export_only or resolved_now) else None
    }, ensure_ascii=False, default=str))


if __name__ == "__main__":
    main()
