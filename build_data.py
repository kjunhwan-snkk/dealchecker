# -*- coding: utf-8 -*-
"""GitHub Pages용 정적 데이터 빌드
- work/dealchecker_db/deals.db → data/meta.json + data/deals_YYYY.json
- 10억원 이상(price >= 100000, 단위 만원)만 수록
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

    regions = {r['code']: dict(r) for r in cur.execute('SELECT * FROM regions')}
    regions_by_id = {r['id']: dict(r) for r in cur.execute('SELECT * FROM regions')}
    sgg = {r['code']: dict(r) for r in cur.execute('SELECT * FROM sgg')}

    # 동별 10억 이상 건수 / 시군구 집계
    dong_cnt = collections.Counter()
    sgg_cnt = collections.Counter()
    sido_cnt = collections.Counter()
    for r in cur.execute('SELECT rid, COUNT(*) n FROM deals WHERE price>=? GROUP BY rid', (MIN_PRICE,)):
        rg = regions_by_id[r['rid']]
        dong_cnt[rg['code']] += r['n']
        sgg_cnt[rg['sgcode']] += r['n']
        sido_cnt[rg['sido']] += r['n']

    # 시군구 좌표 = 소속 법정동 좌표 가중평균
    sgg_xy = {}
    for code, rg in regions.items():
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
    for code, rg in regions.items():
        dongs.setdefault(rg['sgcode'], []).append(
            [code, rg['dong'], dong_cnt.get(code, 0), round(rg['lat'], 6), round(rg['lng'], 6)])
    for k in dongs:
        dongs[k].sort(key=lambda x: -x[2])

    years = {}
    total = cur.execute('SELECT COUNT(*) FROM deals').fetchone()[0]
    mn, mx = cur.execute('SELECT MIN(ym), MAX(ym) FROM deals').fetchone()

    sql = """SELECT d.rid, d.pnu, d.jibun, d.d, d.y, d.m, d.kind, d.use, d.yb, d.price,
                    d.land, d.barea, d.dtype, d.buyer
             FROM deals d WHERE d.price>=? ORDER BY d.d, d.id"""
    for x in cur.execute(sql, (MIN_PRICE,)):
        rg = regions_by_id[x['rid']]
        rec = [rg['code'], x['pnu'], x['jibun'] or '', x['d'], x['kind'], x['use'] or '',
               x['yb'] or 0, int(x['price']), r1(x['land']), r1(x['barea']),
               x['dtype'] or '', x['buyer'] or '']
        years.setdefault(x['y'], []).append(rec)

    for y, rows in years.items():
        with open(os.path.join(OUT, 'deals_%d.json' % y), 'w', encoding='utf-8') as f:
            json.dump(rows, f, ensure_ascii=False, separators=(',', ':'))
        print('deals_%d.json  %d건  %.0f KB' % (y, len(rows), os.path.getsize(os.path.join(OUT, 'deals_%d.json' % y)) / 1024))

    meta = {
        'meta': {
            'src': '국토교통부 상업·업무용 부동산 매매 실거래가',
            'period': '%s ~ %s' % (mn, mx),
            'n': sum(len(v) for v in years.values()),
            'total': total,
            'built': '2026-12-11',
            'minPrice': MIN_PRICE,
        },
        'fields': FIELDS,
        'years': sorted(years.keys()),
        'counts': {'수도권': sum(len(v) for v in years.values()),
                   '서울': sido_cnt.get('서울', 0), '경기': sido_cnt.get('경기', 0), '인천': sido_cnt.get('인천', 0)},
        'sgg': sgg_list,
        'dongs': dongs,
    }
    with open(os.path.join(OUT, 'meta.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, separators=(',', ':'))
    print('meta.json %.0f KB' % (os.path.getsize(os.path.join(OUT, 'meta.json')) / 1024))
    print('sgg', len(sgg_list), 'dongs', sum(len(v) for v in dongs.values()), 'deals', meta['meta']['n'])

    # 검증 출력 (서울 2026-11)
    rows = [r for y, rs in years.items() for r in rs]
    sel = [r for r in rows if r[0].startswith('11') and r[3][:7] == '2026-11']
    pp = sorted(r[7] / (r[9] / 3.305785) for r in sel if r[9] and r[9] > 1)
    print('서울 2026-11: %d건, 거래액 %d만원(%.0f억), 중위 평당가 %.1f만원/평' % (
        len(sel), sum(r[7] for r in sel), sum(r[7] for r in sel) / 10000,
        statistics.median(pp) if pp else 0))


if __name__ == '__main__':
    main()
