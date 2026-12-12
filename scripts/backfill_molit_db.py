#!/usr/bin/env python3
"""
2006~2021 수도권(서울·경기·인천) 상업업무용·토지 실거래 백필 수집기.

두 가지 소스를 지원한다.
  1) bulk (기본): 국토교통부 실거래가 공개시스템(rt.molit.go.kr) 대량 다운로드
     - 시도 × 계약연도 × 물건구분(F 상업업무용 / G 토지) = 3 × 16 × 2 = 96회 다운로드
     - 로그인 불필요, 일일 100회 한도 (시도 기준 계약일자 최대 1년)
     - 원자료는 각 시도·연도 전체(모든 금액대·집합 포함)이며, 필터는 build 단계에서 적용
  2) api: 공공데이터포털 OpenAPI (RTMSDataSvcNrgTrade / RTMSDataSvcLandTrade)
     - 시군구 × 년월 단위. 개발계정 일일 트래픽 한도(상업업무용 10,000 / 토지 1,000) 소진 시
       해당 API를 중단하고 상태에 기록한다(--api 로 명시 실행할 때만 사용).

중요: 국토교통부는 개인정보보호를 위해 상업업무용 일반건축물·토지의 지번을 일부만
공개한다(예: "7**"). 따라서 두 소스 모두 지번이 마스킹된 레코드는 PNU를 만들 수 없고,
pnu를 빈 문자열로 저장한다(가짜 필지번호를 만들지 않는다).

진행 상태는 scripts/backfill_state.json 에 저장되어 언제든 이어받기가 가능하다.
"""
import argparse
import csv
import io
import json
import os
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS = os.path.join(ROOT, "scripts")
DATA_DIR = os.path.join(ROOT, "data")
META_PATH = os.path.join(DATA_DIR, "meta.json")
STATE_PATH = os.path.join(SCRIPTS, "backfill_state.json")
RAW_DIR = os.path.abspath(os.path.join(ROOT, "..", "molit_bulk_raw"))
STAGE_DIR = os.path.abspath(os.path.join(ROOT, "data_stage"))

BULK_URL = "https://rt.molit.go.kr/pt/xls/ptXlsCSVDown.do"
BULK_REFERER = "https://rt.molit.go.kr/pt/xls/xls.do?mobileAt="
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      "Referer": BULK_REFERER}

NRG_URL = "https://apis.data.go.kr/1613000/RTMSDataSvcNrgTrade/getRTMSDataSvcNrgTrade"
LAND_URL = "https://apis.data.go.kr/1613000/RTMSDataSvcLandTrade/getRTMSDataSvcLandTrade"

SIDO = [("11", "서울특별시", "서울"), ("41", "경기도", "경기"), ("28", "인천광역시", "인천")]
THINGS = [("F", "nrg"), ("G", "land")]
YEARS = list(range(2006, 2022))
MIN_AMOUNT = 100000  # 만원 (10억)
LAND_OK = ("대", "공장용지", "창고용지", "잡종지")  # 2022~2026 DB와 동일 기준(사업용 토지)
BULK_DAILY_LIMIT = 100
API_DAILY_LIMIT = {"nrg": 10000, "land": 1000}

SIDO_SHORT = {full: short for _, full, short in SIDO}


# ---------------------------------------------------------------- state helpers
def load_state():
    if os.path.exists(STATE_PATH):
        with open(STATE_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    return {"updated": None, "bulk": {}, "api": {}, "build": {}, "notes": []}


def save_state(state):
    state["updated"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    os.makedirs(SCRIPTS, exist_ok=True)
    tmp = STATE_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False, indent=1)
    os.replace(tmp, STATE_PATH)


# ---------------------------------------------------------------- meta lookup
def build_lookups():
    with open(META_PATH, "r", encoding="utf-8") as f:
        meta = json.load(f)
    sgg_by_name = {}
    for row in meta["sgg"]:
        code, name, sido = row[0], row[1], row[2]
        sgg_by_name[(sido, name)] = code
        if "·" in name:  # 예: 서해구·검단구 → 행정구역 개편 후 분리 명칭도 같은 코드로
            for part in name.split("·"):
                sgg_by_name[(sido, part.strip())] = code
    dong_lookup = {}
    for code, rows in meta["dongs"].items():
        for d in rows:
            dong_lookup[(code, d[1])] = d[0]
            dong_lookup[(code, d[1].replace(" ", ""))] = d[0]
    return meta, sgg_by_name, dong_lookup


def split_address(addr):
    """"경기도 고양시 덕양구 원당동" → ("경기", "고양시 덕양구", "원당동")"""
    parts = (addr or "").split()
    if len(parts) < 3:
        return None
    sido = SIDO_SHORT.get(parts[0])
    if not sido:
        return None
    rest = parts[1:]
    sgg = rest[0]
    k = 1
    if k < len(rest) - 1 and rest[k].endswith("구"):
        sgg = sgg + " " + rest[k]
        k += 1
    dong = " ".join(rest[k:])
    return sido, sgg, dong


def parse_jibun(jibun):
    j = (jibun or "").strip()
    is_san = "2" if j.startswith("산") else "1"
    j_clean = j[1:].strip() if j.startswith("산") else j
    parts = j_clean.split("-")
    bon = "".join(ch for ch in parts[0] if ch.isdigit())[:4].zfill(4)
    bu = "".join(ch for ch in (parts[1] if len(parts) > 1 else "") if ch.isdigit())[:4].zfill(4)
    return is_san, bon, bu


def make_pnu(dong_code, jibun):
    """지번이 마스킹('*')이면 PNU를 만들 수 없으므로 빈 문자열."""
    if not dong_code or not jibun or "*" in jibun:
        return ""
    is_san, bon, bu = parse_jibun(jibun)
    return f"{dong_code}{is_san}{bon}{bu}"


def parse_amount(val):
    digits = "".join(ch for ch in (val or "") if ch.isdigit())
    return int(digits) if digits else 0


def parse_area(val):
    v = (val or "").replace(",", "").strip()
    if not v or v == "-":
        return None
    try:
        f = round(float(v), 1)
        return f or None
    except ValueError:
        return None


# ---------------------------------------------------------------- bulk download
def bulk_download(thing, sido_cd, year, out_path, retries=2):
    data = {
        "srhThingNo": thing, "srhDelngSecd": "1", "srhAddrGbn": "1", "srhLfstsSecd": "1",
        "sidoNm": "", "sggNm": "", "emdNm": "", "loadNm": "", "areaNm": "", "hsmpNm": "",
        "mobileAt": "", "srhFromDt": f"{year}-01-01", "srhToDt": f"{year}-12-31",
        "srhNewRonSecd": "", "srhSidoCd": sido_cd, "srhSggCd": "", "srhEmdCd": "",
        "srhRoadNm": "", "srhLoadCd": "", "srhHsmpCd": "", "srhArea": "",
        "srhFromAmount": "", "srhToAmount": "",
    }
    body = urllib.parse.urlencode(data).encode()
    last = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(BULK_URL, data=body, headers=UA)
            with urllib.request.urlopen(req, timeout=300) as r:
                raw = r.read()
            text = raw.decode("cp949", errors="replace")
            stripped = text.lstrip()
            if stripped.startswith("{"):
                msg = stripped[:300]
                if "다운로드" in msg or "error" in msg:
                    return None, msg
            os.makedirs(os.path.dirname(out_path), exist_ok=True)
            with open(out_path, "wb") as f:
                f.write(raw)
            return raw_txt_rows(text), None
        except Exception as e:  # noqa: BLE001
            last = str(e)
            time.sleep(2 + attempt * 3)
    return None, last


def raw_txt_rows(text):
    return sum(1 for _ in text.splitlines())


def cmd_download(args):
    state = load_state()
    done_key = lambda t, s, y: f"{t}_{s}_{y}"  # noqa: E731
    todays = [k for k, v in state["bulk"].items() if str(v.get("at", "")).startswith(args.today)]
    if len(todays) >= BULK_DAILY_LIMIT:
        print(f"BULK_DAILY_LIMIT reached for {args.today} ({len(todays)})")
        return
    todo = []
    years = [int(args.only_year)] if args.only_year else YEARS
    for thing, _ in THINGS:
        for cd, _, _ in SIDO:
            for y in years:
                if args.only_thing and thing != args.only_thing:
                    continue
                if args.only_sido and cd != args.only_sido:
                    continue
                if args.only_year and str(y) != str(args.only_year):
                    continue
                key = done_key(thing, cd, y)
                if key in state["bulk"] and not args.force:
                    continue
                todo.append((thing, cd, y, key))
    print(f"downloads to do: {len(todo)} (already this day: {len(todays)})")
    for i, (thing, cd, y, key) in enumerate(todo, 1):
        out = os.path.join(RAW_DIR, thing, f"{cd}_{y}.csv")
        rows, err = bulk_download(thing, cd, y, out)
        if err:
            state["bulk"][key] = {"at": datetime.now().strftime("%Y-%m-%d %H:%M"), "error": err}
            print(f"[{i}/{len(todo)}] {key} ERROR {err[:120]}")
            save_state(state)
            if "일일 다운로드" in err:
                print("daily download limit hit; stop")
                return
            continue
        state["bulk"][key] = {"at": datetime.now().strftime("%Y-%m-%d %H:%M"),
                             "rows": rows, "bytes": os.path.getsize(out)}
        save_state(state)
        print(f"[{i}/{len(todo)}] {key} rows={rows} bytes={os.path.getsize(out)}")
        time.sleep(0.8)


# ---------------------------------------------------------------- build stage
def read_bulk_csv(path, kind):
    csv.field_size_limit(10 ** 8)
    with open(path, "rb") as f:
        text = f.read().decode("cp949", errors="replace")
    rows = list(csv.reader(io.StringIO(text)))
    hdr = None
    start = 0
    for i, r in enumerate(rows):
        if r and r[0] == "NO":
            hdr = r
            start = i + 1
            break
    if not hdr:
        return [], []
    idx = {name: k for k, name in enumerate(hdr)}
    data = [r for r in rows[start:] if len(r) == len(hdr)]
    return idx, data


def cmd_build(args):
    meta, sgg_by_name, dong_lookup = build_lookups()
    state = load_state()
    by_year = {}
    stats = {}
    for y in (args.only_year and [int(args.only_year)] or YEARS):
        recs = []
        raw_n = 0
        skip = {"amount": 0, "jip": 0, "jip_share": 0, "jip_cancel": 0, "addr": 0, "no_date": 0, "dup": 0, "jimok": 0}
        seen = set()
        for thing, kind in THINGS:
            for cd, _, _ in SIDO:
                path = os.path.join(RAW_DIR, thing, f"{cd}_{y}.csv")
                if not os.path.exists(path):
                    continue
                idx, data = read_bulk_csv(path, kind)
                if not idx:
                    continue
                raw_n += len(data)
                for r in data:
                    amt = parse_amount(r[idx["거래금액(만원)"]])
                    if amt < MIN_AMOUNT:
                        skip["amount"] += 1
                        continue
                    if "지분구분" in idx and (r[idx["지분구분"]] or "").strip():
                        skip["jip_share"] += 1
                        continue
                    if "해제사유발생일" in idx:
                        cd_day = (r[idx["해제사유발생일"]] or "").strip()
                        if cd_day and cd_day != "-":
                            skip["jip_cancel"] += 1
                            continue
                    if kind == "nrg":
                        if (r[idx["유형"]] or "").strip() == "집합":
                            skip["jip"] += 1
                            continue
                    addr = split_address(r[idx["시군구"]])
                    if not addr:
                        skip["addr"] += 1
                        continue
                    sido, sgg_name, dong = addr
                    sgg_code = sgg_by_name.get((sido, sgg_name))
                    if not sgg_code and " " in sgg_name:
                        # 화성시 만세구·부천시 원미구 등 개편 후 구 명칭 → 시 단위 코드로
                        sgg_code = sgg_by_name.get((sido, sgg_name.split()[0]))
                    dong_code = dong_lookup.get((sgg_code, dong)) if sgg_code else None
                    if not dong_code:
                        dong_code = dong_lookup.get((sgg_code, dong.replace(" ", ""))) if sgg_code else None
                    if not dong_code:
                        skip["addr"] += 1
                        continue
                    ym = (r[idx["계약년월"]] or "").strip()
                    if len(ym) != 6 or not ym.isdigit():
                        skip["no_date"] += 1
                        continue
                    day_raw = (r[idx["계약일"]] or "").strip()
                    day = int(day_raw) if day_raw.isdigit() and 1 <= int(day_raw) <= 31 else 1
                    date = f"{ym[:4]}-{ym[4:6]}-{day:02d}"
                    if kind == "nrg":
                        jibun = (r[idx["지번"]] or "").strip()
                        use = (r[idx["건축물주용도"]] or "").strip()
                        yb_raw = (r[idx["건축년도"]] or "").strip()
                        yb = int(yb_raw) if yb_raw.isdigit() else 0
                        la = parse_area(r[idx["대지면적(㎡)"]])
                        ba = parse_area(r[idx["전용/연면적(㎡)"]])
                        kk = "일반건물"
                    else:
                        jimok = (r[idx["지목"]] or "").strip()
                        if jimok not in LAND_OK:
                            skip["jimok"] = skip.get("jimok", 0) + 1
                            continue
                        jibun = (r[idx["번지"]] or "").strip()
                        use = ""
                        yb = 0
                        la = parse_area(r[idx["계약면적"]])
                        ba = None
                        kk = "토지"
                    if not jibun:
                        skip["addr"] += 1
                        continue
                    key = (dong_code, jibun, date, amt,
                           la if la is not None else 0, ba)
                    if key in seen:
                        skip["dup"] += 1
                        continue
                    seen.add(key)
                    dt = (r[idx["거래유형"]] or "").strip()
                    dt = "" if dt == "-" else dt
                    pnu = make_pnu(dong_code, jibun)
                    recs.append([dong_code, pnu, jibun, date, kk, use, yb, amt,
                                 la if la is not None else 0, ba, dt, ""])
        if args.with_api:
            for kind in ("nrg", "land"):
                for m in range(1, 13):
                    pth = os.path.join(RAW_DIR, "api", f"{kind}_{y}{m:02d}.json")
                    if not os.path.exists(pth):
                        continue
                    with open(pth, "r", encoding="utf-8") as f:
                        per_sgg = json.load(f)
                    for sgg_code, items in per_sgg.items():
                        for it in items:
                            rec = api_record(it, kind, sgg_code, dong_lookup)
                            if not rec:
                                skip["api_filter"] = skip.get("api_filter", 0) + 1
                                continue
                            key = (rec[0], rec[2], rec[3], rec[7], rec[8], rec[9])
                            if key in seen:
                                skip["dup"] += 1
                                continue
                            seen.add(key)
                            recs.append(rec)
        recs.sort(key=lambda r: (r[3], r[7]))
        by_year[y] = recs
        masked = sum(1 for r in recs if not r[1])
        stats[y] = {"raw": raw_n, "kept": len(recs), "masked_jibun": masked, "skip": skip}
        print(f"{y}: raw={raw_n} kept={len(recs)} masked_pnu={masked} skip={skip}")
    # write staging files
    os.makedirs(STAGE_DIR, exist_ok=True)
    for y, recs in by_year.items():
        if not recs and not args.write_empty:
            continue
        with open(os.path.join(STAGE_DIR, f"deals_{y}.json"), "w", encoding="utf-8") as f:
            json.dump(recs, f, ensure_ascii=False, separators=(",", ":"))
    total = sum(len(v) for v in by_year.values())
    summary = {"years": sorted(by_year.keys()), "total": total, "byYear": stats,
               "source": "rt.molit.go.kr bulk CSV (상업업무용 매매·토지 매매)",
               "filter": {"minAmount": MIN_AMOUNT, "exclude": ["집합", "지분", "해제"]},
               "note": "지번 마스킹 레코드는 PNU 없음(pnu 빈 문자열)"}
    with open(os.path.join(STAGE_DIR, "summary.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=1)
    state["build"] = stats
    save_state(state)
    print(json.dumps({"total": total, "byYear": {y: s["kept"] for y, s in stats.items()}},
                     ensure_ascii=False))


# ---------------------------------------------------------------- api stage
def fetch_api(url, skey, lawd, ym):
    items = []
    page = 1
    while True:
        q = f"{url}?serviceKey={skey}&LAWD_CD={lawd}&DEAL_YMD={ym}&numOfRows=1000&pageNo={page}"
        req = urllib.request.Request(q, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=30) as r:
            txt = r.read().decode("utf-8", errors="replace")
        root = ET.fromstring(txt)
        rc = (root.findtext(".//resultCode") or "").strip()
        if rc not in ("00", "000", ""):
            raise RuntimeError(f"API error {rc}: {root.findtext('.//resultMsg')}")
        batch = root.findall(".//item")
        for el in batch:
            items.append({c.tag: (c.text or "").strip() for c in el})
        total = int((root.findtext(".//totalCount") or "0").strip() or "0")
        if page * 1000 >= total or not batch:
            break
        page += 1
    return items


def api_record(it, kind, sgg_code, dong_lookup):
    """OpenAPI item → deals 튜플(12필드). 마스킹 지번은 pnu 빈 문자열."""
    if (it.get("cdealType") or "").strip():
        return None
    amt = parse_amount(it.get("dealAmount", ""))
    if amt < MIN_AMOUNT:
        return None
    if "지분" in (it.get("shareDealingType") or "") or "지분" in (it.get("dealingGbn") or ""):
        return None
    btype = (it.get("buildingType") or "")
    if kind == "nrg" and "집합" in btype:
        return None
    dong = (it.get("umdNm") or "").strip()
    dong_code = dong_lookup.get((sgg_code, dong)) or dong_lookup.get((sgg_code, dong.replace(" ", "")))
    jibun = (it.get("jibun") or "").strip()
    if not dong_code or not jibun:
        return None
    yr = (it.get("dealYear") or "").strip()
    mo = (it.get("dealMonth") or "").strip()
    dy = (it.get("dealDay") or "").strip()
    if not (yr and mo):
        return None
    date = f"{int(yr):04d}-{int(mo):02d}-{(int(dy) if dy.isdigit() else 1):02d}"
    if kind == "nrg":
        kk = "일반건물"
        use = (it.get("buildingUse") or "").strip()
        yb_raw = (it.get("buildYear") or "").strip()
        yb = int(yb_raw) if yb_raw.isdigit() else 0
        la = parse_area(it.get("plottageAr"))
        ba = parse_area(it.get("buildingAr"))
    else:
        if (it.get("jimok") or "").strip() not in LAND_OK:
            return None
        kk = "토지"
        use = ""
        yb = 0
        la = parse_area(it.get("dealArea"))
        ba = None
    dt = (it.get("dealingGbn") or "").strip()
    dt = "" if dt == "-" else dt
    return [dong_code, make_pnu(dong_code, jibun), jibun, date, kk, use, yb, amt,
            la if la is not None else 0, ba, dt, (it.get("buyerGbn") or "").strip()]


def cmd_api(args):
    key = os.environ.get("DATA_GO_KR_API_KEY", "").strip()
    if not key:
        print("ERROR: DATA_GO_KR_API_KEY missing", file=sys.stderr)
        sys.exit(2)
    skey = urllib.parse.quote(key, safe="%")
    state = load_state()
    meta, _, _ = build_lookups()
    meta_sgg = {row[0]: row for row in meta["sgg"]}
    today = datetime.now().strftime("%Y-%m-%d")
    api_state = state.setdefault("api", {})
    os.makedirs(os.path.join(RAW_DIR, "api"), exist_ok=True)

    kind = args.kind
    url = NRG_URL if kind == "nrg" else LAND_URL
    st = api_state.setdefault(kind, {"date": today, "calls": 0, "months": [], "exhausted": False})
    if st.get("date") != today:
        st.update({"date": today, "calls": 0, "exhausted": False})
    if st.get("exhausted"):
        print(f"{kind}: exhausted today")
        return
    limit = API_DAILY_LIMIT[kind]
    sgg_list = [sg for sg in meta_sgg if meta_sgg[sg][2] in args.sido_list]
    for y in range(args.from_year, args.to_year + 1):
        for m in range(1, 13):
            ym = f"{y}{m:02d}"
            if ym in st["months"]:
                continue
            out = {}
            for sg in sgg_list:
                if st["calls"] >= limit - args.reserve:
                    st["exhausted"] = True
                    print(f"{kind}: quota limit reached (calls={st['calls']})")
                    save_state(state)
                    return
                try:
                    out[sg] = fetch_api(url, skey, sg, ym)
                except Exception as e:  # noqa: BLE001
                    msg = str(e)
                    st["calls"] += 1
                    if "22" in msg or "LIMIT" in msg.upper() or "429" in msg:
                        st["exhausted"] = True
                        print(f"{kind}: quota error {sg}/{ym}: {msg[:100]}")
                        save_state(state)
                        return
                    print(f"{kind}: error {sg}/{ym}: {msg[:100]}")
                    out[sg] = []
                    continue
                st["calls"] += 1
                time.sleep(0.05)
            with open(os.path.join(RAW_DIR, "api", f"{kind}_{ym}.json"), "w", encoding="utf-8") as f:
                json.dump(out, f, ensure_ascii=False)
            st["months"].append(ym)
            save_state(state)
            print(f"{kind} {ym} saved calls={st['calls']}")
    print(json.dumps({"kind": kind, "calls": st["calls"], "months": len(st["months"])}, ensure_ascii=False))


def cmd_report(args):
    state = load_state()
    print(json.dumps(state, ensure_ascii=False, indent=1)[:6000])


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)

    d = sub.add_parser("download", help="rt.molit.go.kr bulk CSV 다운로드")
    d.add_argument("--only-thing", choices=["F", "G"])
    d.add_argument("--only-sido", choices=["11", "41", "28"])
    d.add_argument("--only-year")
    d.add_argument("--force", action="store_true")
    d.add_argument("--today", default=datetime.now().strftime("%Y-%m-%d"))
    d.set_defaults(func=cmd_download)

    b = sub.add_parser("build", help="원자료 → 필터 → 연도별 스테이징 JSON")
    b.add_argument("--only-year")
    b.add_argument("--write-empty", action="store_true")
    b.add_argument("--with-api", action="store_true")
    b.set_defaults(func=cmd_build)

    a = sub.add_parser("api", help="공공데이터포털 OpenAPI 보강 수집(한도 소진 시 중단)")
    a.add_argument("--kind", choices=["nrg", "land"], default="land")
    a.add_argument("--sido-list", nargs="*", default=["인천"])
    a.add_argument("--from-year", type=int, default=2014)
    a.add_argument("--to-year", type=int, default=2021)
    a.add_argument("--reserve", type=int, default=100)
    a.set_defaults(func=cmd_api)

    r = sub.add_parser("report", help="진행 상태 출력")
    r.set_defaults(func=cmd_report)

    args = ap.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
