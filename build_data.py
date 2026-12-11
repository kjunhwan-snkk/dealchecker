# -*- coding: utf-8 -*-
"""GitHub Pages용 정적 데이터 빌드
- work/dealchecker_db/deals.db → data/meta.json + data/deals_YYYY.json
- 10억원 이상(price >= 100000, 단위 만원)만 수록
- 동일 거래 중복 행(같은 PNU·계약일·금액·면적·유형·용도)은 1건만 유지
"""
import json, os, sqlite3, statistics, collections

HERE = os.path.dirname(os.path.abspath(__file__))
DB = os.path.join(HERE, '..', 'dealchecker_db', 'deals.db')
OUT = os.path.join(HERE, 'data')
os.makedirs(OUT, exist_ok=True)

FIELDS = ["c", "pn", "j", "d", "k", "u", "yb", "p", "la", "ba", "dt", "by"]
MIN_PRICE = 100000  # 만원 = 10억


def r1(v):
    return None if v is None else round(float(v), 1)


def main():
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    cur = con.cursor()

    regions_by_id = {r['id']: dict(r) for r in cur.execute('SELECT * FROM regions')}
    region_by_code = {r['code']: r for r in regions_by_id.values()}
    sgg = {r['code']: dict(r) for r in cur.execute('SELECT * FROM sgg')}

    rows = list(cur.execute("""
        SELECT d.rid, d.pnu, d.jibun, d.d, d.y, d.m, d.kind, d.use, d.yb, d.price,
               d.land, d.barea, d.dtype, d.buyer
        FROM deals d ORDER BY d.d, d.id
    """))

    # ---- 중복 제거 (같은 필지·계약일·금액·면적·유형·용도 = 같은 거래)
    seen = set()
    uniq_all = 0
    uniq_deals = 0
    by_year = collections.OrderedDict()
    for x in rows:
        key = (x['pnu'], x['d'], x['price'], x['land'], x['barea'], x['kind'], x['use'])
        if key in seen:
            continue
        seen.add(key)
        uniq_all += 1
        if x['price'] < MIN_PRICE:
            continue
        uniq_deals += 1
        rg = regions_by_id[x['rid']]
        rec = [rg['code'], x['pnu'], x['jibun'] or '', x['d'], x['kind'], x['use'] or '',
               x['yb'] or 0, int(x['price']), r1(x['land']), r1(x['barea']),
               x['dtype'] or '', x['buyer'] or '']
        by_year.setdefault(x['y'], []).append(rec)

    # ---- 집계용 (중복 제거된 10억 이상)
    dong_cnt = collections.Counter()
    sgg_cnt = collections.Counter()
    sido_cnt = collections.Counter()
    for y, recs in by_year.items():
        for r in recs:
            rg = region_by_code.get(r[0])
            if rg is None:
                continue
            dong_cnt[rg['code']] += 1
            sgg_cnt[rg['sgcode']] += 1
            sido_cnt[rg['sido']] += 1

    sgg_xy = {}
    for code, rg in regions_by_id.items():
        s = sgg_xy.setdefault(rg['sgcode'], [0.0, 0.0, 0])
        s[0] += rg['lat'] or 0
        s[1] += rg['lng'] or 0
        s[2] += 1

    sgg_list = []
    for code, g in sgg.items():
        xy = sgg_xy.get(code, [0, 0, 1])
        sgg_list.append([code, g['name'], g['sido'], sgg_cnt.get(code, 0),
                         round(xy[0] / max(1, xy[2]), 6), round(xy[1] / max(1, xy[2]), 6)])
    sgg_list.sort(key=lambda x: ({'서울': 0, '경기': 1, '인천': 2}.get(x[2], 9), x[1]))

    dongs = {}
    for _rgid, rg in regions_by_id.items():
        dongs.setdefault(rg['sgcode'], []).append(
            [rg['code'], rg['dong'], dong_cnt.get(rg['code'], 0), round(rg['lat'], 6), round(rg['lng'], 6)])
    for k in dongs:
        dongs[k].sort(key=lambda x: -x[2])

    total = sum(len(v) for v in by_year.values())
    mn, mx = cur.execute('SELECT MIN(ym), MAX(ym) FROM deals').fetchone()

    for y, recs in by_year.items():
        with open(os.path.join(OUT, 'deals_%d.json' % y), 'w', encoding='utf-8') as f:
            json.dump(recs, f, ensure_ascii=False, separators=(',', ':'))
        print('deals_%d.json  %d건  %.0f KB' % (y, len(recs), os.path.getsize(os.path.join(OUT, 'deals_%d.json' % y)) / 1024))

    meta = {
        'meta': {
            'src': '국토교통부 상업·업무용 부동산 매매 실거래가',
            'period': '%s ~ %s' % (mn, mx),
            'n': total,
            'total': uniq_all,
            'raw': len(rows),
            'built': '2026-12-11',
            'minPrice': MIN_PRICE,
        },
        'fields': FIELDS,
        'years': sorted(by_year.keys()),
        'counts': {'수도권': total,
                   '서울': sido_cnt.get('서울', 0), '경기': sido_cnt.get('경기', 0), '인천': sido_cnt.get('인천', 0)},
        'sgg': sgg_list,
        'dongs': dongs,
    }
    with open(os.path.join(OUT, 'meta.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, separators=(',', ':'))
    print('meta.json %.0f KB' % (os.path.getsize(os.path.join(OUT, 'meta.json')) / 1024))
    print('rows', len(rows), '→ unique', uniq_all, '| 10억 이상', total, '(raw', len([r for r in rows if r['price'] >= MIN_PRICE]), ')')
    print('sgg', len(sgg_list), 'dongs', sum(len(v) for v in dongs.values()))

    # 검증
    recs = [r for v in by_year.values() for r in v]
    sel = [r for r in recs if r[0].startswith('11') and r[3][:7] == '2026-11']
    pp = sorted(r[7] / (r[8] / 3.305785) for r in sel if r[8] and r[8] > 1)
    print('서울 2026-11: %d건, 거래액 %d만원(%.0f억), 중위 평당가 %.1f만원/평' % (
        len(sel), sum(r[7] for r in sel), sum(r[7] for r in sel) / 10000,
        statistics.median(pp) if pp else 0))


if __name__ == '__main__':
    main()
