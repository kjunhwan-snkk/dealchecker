#!/usr/bin/env python3
"""지가변동률 시점수정 지수(data/land_index.json) 갱신 스크립트.

한국부동산원 부동산통계정보시스템(R-ONE) 오픈API의 '(월) 지역별 지가변동률'
(통계표 A_2024_00903)을 시·도 단위로 받아 월별 변동률과 누적지수를 만든다.

- 인증키 없이 호출하면 sample 모드로 첫 5건만 내려오므로, 5개월 단위로
  시작 시점을 옮겨가며 끝까지 수집한다(2022-01 ~ 최신 공표월).
- R-ONE API는 CORS/JSONP를 지원하지 않아 브라우저에서 직접 호출할 수 없다.
  그래서 이 스크립트로 미리 받아 정적 JSON으로 커밋하고, address.html이
  fetch('data/land_index.json')으로 읽는다.

사용:  python3 scripts/fetch_land_index.py
       (월 1회, 25일경 공표 후 실행 → git commit/push)
"""
import json
import os
import time
import urllib.request

BASE = "https://www.reb.or.kr/r-one/openapi/SttsApiTblData.do"
STATBL = "A_2024_00903"          # (월) 지역별 지가변동률
ITM = "100001"                   # 변동률
REGIONS = {"서울": 500007, "경기": 500021, "인천": 500013, "전국": 500001}
START = (2022, 1)
OUT = os.path.join(os.path.dirname(__file__), "..", "data", "land_index.json")


def months(start, end):
    y, m = start
    out = []
    while (y, m) <= end:
        out.append(f"{y}{m:02d}")
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return out


def fetch(cid, start_ym):
    url = (f"{BASE}?STATBL_ID={STATBL}&DTACYCLE_CD=MM&CLS_ID={cid}"
           f"&ITM_ID={ITM}&START_WRTTIME={start_ym}&Type=json")
    with urllib.request.urlopen(url, timeout=25) as r:
        data = json.load(r)
    body = data.get("SttsApiTblData")
    if not body:
        return {}
    return {x["WRTTIME_IDTFR_ID"]: float(x["DTA_VAL"]) for x in body[1].get("row", [])}


def series_for(cid):
    year, month = START
    series = {}
    # 5건씩만 내려오므로 5개월 단위로 시작점을 밀어가며 수집
    while year <= 2030:
        got = fetch(cid, f"{year}{month:02d}")
        if not got:
            break
        series.update(got)
        last = max(got)
        y, m = int(last[:4]), int(last[4:])
        m += 1
        if m == 13:
            y, m = y + 1, 1
        year, month = y, m
        time.sleep(0.2)
    return dict(sorted(series.items()))


def main():
    regions, cum = {}, {}
    for name, cid in REGIONS.items():
        s = series_for(cid)
        if not s:
            print(f"skip {name}: no rows")
            continue
        regions[name] = {m: round(v, 3) for m, v in s.items()}
        idx, v = {}, 100.0
        for m in sorted(s):
            v *= 1 + s[m] / 100
            idx[m] = round(v, 3)
        cum[name] = idx
        print(f"{name}: {len(s)}개월 {min(s)}~{max(s)} 누적 {v - 100:+.2f}%")

    latest = max(max(v) for v in regions.values())
    months_all = months(START, (int(latest[:4]), int(latest[4:])))
    missing = [m for m in months_all if any(m not in regions[k] for k in regions)]
    if missing:
        print("주의: 누락 월", missing)

    out = {
        "source": "한국부동산원 부동산통계정보시스템(R-ONE) · (월) 지역별 지가변동률 [통계표 A_2024_00903]",
        "sourceUrl": "https://www.reb.or.kr/r-one/stat/statStblMain.do?STATBL_ID=A_2024_00903&DTACYCLE_CD=MM",
        "unit": "% (전월 대비)",
        "baseMonth": months_all[0],
        "latestMonth": latest,
        "generatedAt": time.strftime("%Y-%m-%d"),
        "level": "시·도",
        "note": "월별 전월 대비 지가변동률(%). 2022-01=100 누적지수(cumIndex)로 사례시점→평가기준일 시점수정 배율을 계산한다. 시·군·구 단위 지수는 R-ONE 인증키가 필요해 시·도 지수를 적용한다.",
        "regions": regions,
        "cumIndex": cum,
        "incheonReorg2026": {
            "effective": "2026-07-01",
            "districts": ["영종구", "서해구", "검단구", "제물포구"],
            "note": "2026-07-01 인천 행정구역 개편으로 신설된 구. 시·도 단위 지수를 적용하므로 시점수정은 '인천' 지수로 동일하게 계산되고, VWorld가 신설 구명을 반환해도 인천으로 매핑한다.",
        },
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print("wrote", os.path.abspath(OUT))


if __name__ == "__main__":
    main()
