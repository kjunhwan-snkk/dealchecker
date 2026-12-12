/* =========================================================================
   규모검토 — 필지 건축규모 사전검토
   구성: VWorld 조회 → 용도지역 상한(서울시 조례·법정·지구단위) → 용도 프리셋
        → 규모·층별면적 계산 → 2D/3D/주차 도면 → 사업수지 → 검토이력 → 인쇄
   ========================================================================= */
(function (window, document) {
  "use strict";

  var PY = 3.305785;
  var VW_KEY = "7F2C87C8-D328-45AB-8FEE-5F46E457C8F9";
  var LS_HIST = "dc_volume_history_v1";
  var LS_PARAM = "dc_volume_params_v1";

  /* ---- 용도지역 상한 ----
     ZONE = 국토의 계획 및 이용에 관한 법률 시행령 제85조 법정 상한
     SEOUL_ZONE = 서울특별시 도시계획 조례 제55조(용적률)·제46조(건폐율) 기준 */
  var ZONE = {
    "제1종전용주거지역": { bcr: 50, far: 100 },
    "제2종전용주거지역": { bcr: 50, far: 150 },
    "제1종일반주거지역": { bcr: 60, far: 150 },
    "제2종일반주거지역": { bcr: 60, far: 250 },
    "제3종일반주거지역": { bcr: 50, far: 300 },
    "준주거지역": { bcr: 70, far: 500 },
    "중심상업지역": { bcr: 90, far: 1500 },
    "일반상업지역": { bcr: 80, far: 1300 },
    "근린상업지역": { bcr: 70, far: 900 },
    "유통상업지역": { bcr: 80, far: 1100 },
    "전용공업지역": { bcr: 70, far: 300 },
    "일반공업지역": { bcr: 70, far: 350 },
    "준공업지역": { bcr: 70, far: 400 },
    "보전녹지지역": { bcr: 20, far: 80 },
    "생산녹지지역": { bcr: 20, far: 50 },
    "자연녹지지역": { bcr: 20, far: 100 },
    "계획관리지역": { bcr: 40, far: 100 },
    "생산관리지역": { bcr: 20, far: 80 },
    "보전관리지역": { bcr: 20, far: 80 },
    "농림지역": { bcr: 20, far: 100 },
    "자연환경보전지역": { bcr: 20, far: 80 }
  };
  var SEOUL_ZONE = {
    "제1종전용주거지역": { bcr: 50, far: 100 },
    "제2종전용주거지역": { bcr: 50, far: 120 },
    "제1종일반주거지역": { bcr: 60, far: 150 },
    "제2종일반주거지역": { bcr: 60, far: 200 },
    "제3종일반주거지역": { bcr: 50, far: 250 },
    "준주거지역": { bcr: 60, far: 400 },
    "중심상업지역": { bcr: 60, far: 1000 },
    "일반상업지역": { bcr: 60, far: 800 },
    "근린상업지역": { bcr: 60, far: 600 },
    "유통상업지역": { bcr: 60, far: 600 },
    "전용공업지역": { bcr: 60, far: 200 },
    "일반공업지역": { bcr: 60, far: 200 },
    "준공업지역": { bcr: 60, far: 400 },
    "보전녹지지역": { bcr: 20, far: 50 },
    "생산녹지지역": { bcr: 20, far: 50 },
    "자연녹지지역": { bcr: 20, far: 50 },
    "계획관리지역": { bcr: 40, far: 100 },
    "생산관리지역": { bcr: 20, far: 80 },
    "보전관리지역": { bcr: 20, far: 80 },
    "농림지역": { bcr: 20, far: 100 },
    "자연환경보전지역": { bcr: 20, far: 80 }
  };

  /* ---- 주차 산정 기준 (서울시 주차장 설치 및 관리 조례 별표2) ----
     근생·숙박 134㎡/대, 일반업무·판매 100㎡/대, 주거는 세대·호실 기준 */
  var USE_LIST = [
    { k: "근생(소매)", rate: 134 },
    { k: "근생(음식점)", rate: 134 },
    { k: "근생(의원)", rate: 134 },
    { k: "업무시설(사무소)", rate: 100 },
    { k: "판매시설", rate: 100 },
    { k: "숙박시설", rate: 134 },
    { k: "공동주택(세대)", rate: 0, dwell: "housing" },
    { k: "오피스텔(호실)", rate: 0, dwell: "officetel" },
    { k: "문화집회시설", rate: 100 },
    { k: "의료시설", rate: 100 },
    { k: "교육연구시설", rate: 200 },
    { k: "공장", rate: 300 },
    { k: "창고시설", rate: 267 }
  ];
  var USE_RATE = {}, USE_ITEM = {};
  USE_LIST.forEach(function (u) { USE_RATE[u.k] = u.rate; USE_ITEM[u.k] = u; });

  /* ---- 용도 프리셋: 선택 한 번으로 층고·코어율·매스·주차·단가를 전환 ---- */
  var MAIN_USE = {
    retail: {
      label: "근린생활시설 (리테일·상가)", short: "근생",
      f1: 4.5, fh: 3.8, b1: 3.8, b2: 3.5,
      core: 0.035, coreMin: 24, coreType: "simple",
      low: 2, upper: 88, basement: 82,
      rgb: "216,196,150", c3d: 0xc9a86a, c3dSel: 0xefdfc0,
      eff: 0.62, cost: 1300, sale: 3000, rent: "월 4.5~6.5만원/㎡",
      park: "근생 134㎡/대",
      uses: function (n) {
        var a = [];
        for (var f = 1; f <= n; f++) a.push(f === 1 ? "근생(소매)" : f <= 2 ? "근생(음식점)" : f <= 4 ? "근생(의원)" : "근생(소매)");
        return a;
      }
    },
    office: {
      label: "업무시설 (오피스)", short: "업무",
      f1: 5.0, fh: 3.9, b1: 4.2, b2: 3.8,
      core: 0.075, coreMin: 60, coreType: "large",
      low: 1, upper: 100, basement: 85,
      rgb: "160,190,209", c3d: 0x8fb3c9, c3dSel: 0xe2f2f8,
      eff: 0.68, cost: 1500, sale: 3200, rent: "월 3.0~4.2만원/㎡",
      park: "업무 100㎡/대",
      uses: function (n) {
        var a = [];
        for (var f = 1; f <= n; f++) a.push(f === 1 ? "근생(소매)" : "업무시설(사무소)");
        return a;
      }
    },
    mixed: {
      label: "복합 (저층 근생 + 상층 업무)", short: "복합",
      f1: 4.8, fh: 3.9, b1: 4.0, b2: 3.6,
      core: 0.06, coreMin: 40, coreType: "large",
      low: 2, upper: 82, basement: 84,
      rgb: "158,199,179", c3d: 0x9ec7b3, c3dSel: 0xdff0e7,
      eff: 0.65, cost: 1450, sale: 3300, rent: "근생 5.0 · 업무 3.6만원/㎡",
      park: "근생 134 · 업무 100㎡/대",
      uses: function (n) {
        var a = [];
        for (var f = 1; f <= n; f++) a.push(f <= 2 ? "근생(소매)" : f === 3 ? "근생(음식점)" : "업무시설(사무소)");
        return a;
      }
    },
    housing: {
      label: "공동주택 (아파트·다세대)", short: "공동주택",
      f1: 3.6, fh: 3.0, b1: 3.5, b2: 3.3,
      core: 0.045, coreMin: 30, coreType: "normal",
      low: 1, upper: 78, basement: 88,
      rgb: "216,195,160", c3d: 0xd8c3a0, c3dSel: 0xf2e8d4,
      eff: 0.65, hh: 84.9, hhPer: 1.0, dwellLabel: "공동주택",
      cost: 1100, sale: 3500, rent: "분양·전세 중심",
      park: "세대당 1대 (전용 60㎡ 초과)",
      uses: function (n) {
        var a = [];
        for (var f = 1; f <= n; f++) a.push("공동주택(세대)");
        return a;
      }
    },
    officetel: {
      label: "오피스텔 (주거·업무형)", short: "오피스텔",
      f1: 3.6, fh: 3.0, b1: 3.5, b2: 3.3,
      core: 0.05, coreMin: 30, coreType: "normal",
      low: 1, upper: 80, basement: 86,
      rgb: "168,198,201", c3d: 0xa8c6c9, c3dSel: 0xe3f2f3,
      eff: 0.55, hh: 45, hhPer: 0.8, dwellLabel: "오피스텔",
      cost: 1150, sale: 2400, rent: "월 2.2~3.2만원/㎡",
      park: "호실당 0.8대 (전용 30~60㎡)",
      uses: function (n) {
        var a = [];
        for (var f = 1; f <= n; f++) a.push(f === 1 ? "근생(소매)" : "오피스텔(호실)");
        return a;
      }
    },
    hotel: {
      label: "숙박시설 (호텔·생활숙박)", short: "숙박",
      f1: 4.5, fh: 3.4, b1: 4.0, b2: 3.6,
      core: 0.08, coreMin: 45, coreType: "large",
      low: 1, upper: 90, basement: 85,
      rgb: "183,158,201", c3d: 0xb79ec9, c3dSel: 0xeadff5,
      eff: 0.60, cost: 1600, sale: 3000, rent: "객실 단가 기준 별도",
      park: "숙박 134㎡/대",
      uses: function (n) {
        var a = [];
        for (var f = 1; f <= n; f++) a.push(f === 1 ? "근생(음식점)" : "숙박시설");
        return a;
      }
    },
    sales: {
      label: "판매시설 (대형 리테일)", short: "판매",
      f1: 5.0, fh: 4.5, b1: 3.8, b2: 3.5,
      core: 0.06, coreMin: 40, coreType: "large",
      low: 2, upper: 95, basement: 82,
      rgb: "207,154,122", c3d: 0xcf9a7a, c3dSel: 0xf3dbc9,
      eff: 0.70, cost: 1350, sale: 2600, rent: "월 2.8~4.0만원/㎡",
      park: "판매 100㎡/대",
      uses: function (n) {
        var a = [];
        for (var f = 1; f <= n; f++) a.push("판매시설");
        return a;
      }
    }
  };
  var MAIN_USE_ORDER = ["retail", "office", "mixed", "housing", "officetel", "hotel", "sales"];

  var CORE_TYPES = {
    simple: { label: "간소형 · WC 층내", factor: 0.035, min: 24, name: "계단 1 · EV 1" },
    normal: { label: "일반형 · 공용 WC", factor: 0.055, min: 36, name: "계단 2 · EV 2 · WC" },
    large: { label: "확장형 · WC·EV 확대", factor: 0.075, min: 54, name: "계단 2 · EV 3 · WC" }
  };

  var S = {
    ready: false,
    addr: "",
    pnu: "",
    lat: 0, lng: 0,
    la: 0,
    jiga: 0,
    jimok: "",
    designations: [],
    districts: [],
    dgu: [],           // 지구단위계획구역 지정 내역
    basis: "seoul",    // seoul | legal | district
    plan: { base: 0, allow: 0, cap: 0, bcr: 0 },  // 지구단위계획 직접입력
    mainUse: "mixed",
    ring: [],          // WGS84 [[lng,lat],...]
    localPoly: [],     // meters
    bldg: null,
    view: "plan",
    floor: 1,
    zoom: 1,
    panX: 0, panY: 0,
    params: null,
    M: null,
    savedParams: null
  };

  /* ---------------- helpers ---------------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function n0(v) { return (v == null || isNaN(v)) ? "-" : Math.round(v).toLocaleString("ko-KR"); }
  function n1(v) { return (v == null || isNaN(v)) ? "-" : (Math.round(v * 10) / 10).toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }); }
  function n2(v) { return (v == null || isNaN(v)) ? "-" : (Math.round(v * 100) / 100).toLocaleString("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function pyeong(m2) { return m2 / PY; }
  function m2p(m2) { return n0(m2) + "㎡ · " + n1(pyeong(m2)) + "평"; }
  function eok(manwon) { // 만원 → 억원 문자열
    if (manwon == null || isNaN(manwon)) return "-";
    var e = manwon / 10000;
    if (Math.abs(e) >= 100) return n0(e) + "억";
    return n2(e) + "억";
  }
  function setStatus(msg, kind) {
    var box = $("#vs-status");
    if (!msg) { box.hidden = true; return; }
    box.hidden = false;
    box.className = "vs-alert vs-noprint" + (kind === "ok" ? " ok" : kind === "err" ? " err" : "");
    $("#vs-status-msg").textContent = msg;
  }

  function jsonp(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var cb = "_vw" + Math.random().toString(36).slice(2);
      var sc = document.createElement("script");
      var done = false;
      var timer = setTimeout(function () {
        if (done) return; done = true; cleanup(); reject(new Error("timeout"));
      }, timeoutMs || 9000);
      function cleanup() {
        clearTimeout(timer);
        if (sc.parentNode) sc.parentNode.removeChild(sc);
        try { delete window[cb]; } catch (e) { window[cb] = undefined; }
      }
      window[cb] = function (res) { if (done) return; done = true; cleanup(); resolve(res); };
      sc.onerror = function () { if (done) return; done = true; cleanup(); reject(new Error("network")); };
      sc.src = url + (url.indexOf("?") >= 0 ? "&" : "?") + "callback=" + cb;
      (document.head || document.body).appendChild(sc);
    });
  }
  function vwData(params) {
    var domain = location.hostname || "kjunhwan-snkk.github.io";
    var qs = Object.keys(params).map(function (k) {
      return k + "=" + encodeURIComponent(params[k]);
    }).join("&");
    return jsonp("https://api.vworld.kr/req/data?service=data&request=GetFeature&version=2.0&format=json&errorformat=json&key=" +
      encodeURIComponent(VW_KEY) + "&domain=" + encodeURIComponent(domain) + "&crs=EPSG:4326&" + qs);
  }
  function vwNed(path, params) {
    var domain = location.hostname || "kjunhwan-snkk.github.io";
    var qs = Object.keys(params).map(function (k) { return k + "=" + encodeURIComponent(params[k]); }).join("&");
    return jsonp("https://api.vworld.kr/ned/data/" + path + "?key=" + encodeURIComponent(VW_KEY) +
      "&domain=" + encodeURIComponent(domain) + "&format=json&" + qs);
  }
  function feats(res) {
    var fc = res && res.response && res.response.result && res.response.result.featureCollection;
    return (fc && fc.features) || [];
  }

  /* ---------------- geometry ---------------- */
  function ringOf(feature) {
    var g = feature && feature.geometry;
    if (!g || !g.coordinates) return [];
    var coords = g.coordinates;
    if (g.type === "Polygon") return coords[0] || [];
    if (g.type === "MultiPolygon") {
      var best = [], bestA = 0;
      coords.forEach(function (poly) {
        var r = poly[0] || [];
        var a = Math.abs(ringArea(r));
        if (a > bestA) { bestA = a; best = r; }
      });
      return best;
    }
    return [];
  }
  function polyRingsOf(feature) {
    var g = feature && feature.geometry;
    if (!g || !g.coordinates) return [];
    if (g.type === "Polygon") return [g.coordinates[0] || []];
    if (g.type === "MultiPolygon") return g.coordinates.map(function (p) { return p[0] || []; });
    return [];
  }
  function ringArea(ring) {
    var a = 0;
    for (var i = 0, n = ring.length; i < n; i++) {
      var p = ring[i], q = ring[(i + 1) % n];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return a / 2;
  }
  function project(ring, lat0, lng0) {
    var mPerLat = 110574, mPerLng = 111320 * Math.cos(lat0 * Math.PI / 180);
    return ring.map(function (p) {
      return [(p[0] - lng0) * mPerLng, (p[1] - lat0) * mPerLat];
    });
  }
  function centroid(poly) {
    var cx = 0, cy = 0, a = 0;
    for (var i = 0, n = poly.length; i < n; i++) {
      var p = poly[i], q = poly[(i + 1) % n];
      var cr = p[0] * q[1] - q[0] * p[1];
      a += cr; cx += (p[0] + q[0]) * cr; cy += (p[1] + q[1]) * cr;
    }
    if (Math.abs(a) < 1e-9) {
      var sx = 0, sy = 0;
      poly.forEach(function (p) { sx += p[0]; sy += p[1]; });
      return [sx / poly.length, sy / poly.length];
    }
    a *= 3;
    return [cx / a, cy / a];
  }
  function areaOf(poly) { return Math.abs(ringArea(poly)); }
  function scalePoly(poly, f) {
    var c = centroid(poly);
    return poly.map(function (p) { return [c[0] + (p[0] - c[0]) * f, c[1] + (p[1] - c[1]) * f]; });
  }
  function pointInPoly(pt, poly) {
    var x = pt[0], y = pt[1], inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  function bbox(poly) {
    var b = [1e9, 1e9, -1e9, -1e9];
    poly.forEach(function (p) {
      b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]);
      b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]);
    });
    return b;
  }
  function multiPolyArea(mp) {
    var a = 0;
    (mp || []).forEach(function (poly) {
      if (!poly.length) return;
      a += Math.abs(ringArea(poly[0]));
      for (var i = 1; i < poly.length; i++) a -= Math.abs(ringArea(poly[i]));
    });
    return Math.max(0, a);
  }
  function biggestRing(mp) {
    var best = null, bestA = 0;
    (mp || []).forEach(function (poly) {
      var r = poly && poly[0];
      if (!r || r.length < 3) return;
      var a = Math.abs(ringArea(r));
      if (a > bestA) { bestA = a; best = r; }
    });
    return best;
  }

  // 대지 경계 안에 들어오는 건축 바닥: 중심 배율 후 대지와 교집합으로 보정
  var FOOT_CACHE = {};
  function footprintPoly(poly, targetArea) {
    var key = Math.round(targetArea);
    if (FOOT_CACHE[key]) return FOOT_CACHE[key];
    var base = areaOf(poly);
    if (!base || targetArea <= 0) return poly;
    var f = Math.sqrt(targetArea / base);
    var scale = Math.min(0.995, f);
    var best = null, bestA = 0;
    for (var i = 0; i < 24; i++) {
      var cand = scalePoly(poly, scale);
      var clipped = cand;
      if (window.polygonClipping) {
        try {
          var res = window.polygonClipping.intersection([poly], [cand]);
          var r = biggestRing(res);
          if (r) clipped = r;
        } catch (e) {}
      }
      var a = areaOf(clipped);
      if (a > bestA) { bestA = a; best = clipped; }
      if (a >= targetArea * 0.98) break;
      scale = Math.min(0.995, scale * 1.02);
    }
    if (!best) best = scalePoly(poly, Math.min(0.995, f));
    FOOT_CACHE[key] = best;
    return best;
  }

  /* ---------------- 조회 ---------------- */
  function lookupPnu(addr, lat, lng) {
    if (addr && /\d/.test(addr)) {
      return jsonp("https://api.vworld.kr/req/search?service=search&request=search&version=2.0&crs=EPSG:4326" +
        "&size=1&page=1&type=address&category=parcel&format=json&errorFormat=json&key=" + encodeURIComponent(VW_KEY) +
        "&query=" + encodeURIComponent(addr)).then(function (r) {
        var it = r && r.response && r.response.result && r.response.result.items && r.response.result.items[0];
        if (!it || !it.id) throw new Error("주소를 찾지 못했습니다.");
        return {
          pnu: it.id,
          lat: it.point ? parseFloat(it.point.y) : lat,
          lng: it.point ? parseFloat(it.point.x) : lng,
          addr: (it.address && it.address.parcel) || addr
        };
      });
    }
    return vwData({
      data: "LP_PA_CBND_BUBUN", geomFilter: "POINT(" + lng + " " + lat + ")",
      size: 1, page: 1, geometry: "false", attribute: "true"
    }).then(function (r) {
      var f = feats(r)[0];
      if (!f || !f.properties || !f.properties.pnu) throw new Error("이 지점의 필지를 찾지 못했습니다.");
      return { pnu: f.properties.pnu, lat: lat, lng: lng, addr: f.properties.addr || addr };
    });
  }

  function loadParcel(addr, lat, lng) {
    setStatus("VWorld에서 필지 정보를 조회하는 중입니다…");
    var ringP = null;
    return lookupPnu(addr, lat, lng).then(function (base) {
      S.pnu = base.pnu; S.addr = base.addr; S.lat = base.lat; S.lng = base.lng;
      ringP = vwData({
        data: "LP_PA_CBND_BUBUN", geomFilter: "POINT(" + base.lng + " " + base.lat + ")",
        size: 1, page: 1, geometry: "true", attribute: "true"
      }).then(function (r) {
        var f = feats(r)[0];
        if (f) {
          S.ring = ringOf(f);
          if (f.properties) {
            if (f.properties.jiga) { S.jiga = parseFloat(f.properties.jiga) || 0; S.jigaYear = String(f.properties.gosi_year || ""); }
            if (f.properties.addr) S.addr = f.properties.addr;
          }
        }
        return f;
      }).catch(function () { return null; });

      var laP = vwNed("ladfrlList", { pnu: base.pnu, numOfRows: 1, pageNo: 1 }).then(function (r) {
        var f = r && r.ladfrlVOList && r.ladfrlVOList.ladfrlVOList && r.ladfrlVOList.ladfrlVOList[0];
        if (f) {
          S.la = parseFloat(f.lndpclAr) || S.la;
          S.jimok = f.lndcgrCodeNm || "";
          if (f.ldCodeNm) S.ldCodeNm = f.ldCodeNm;
        }
      }).catch(function () {});

      var priceP = vwNed("getIndvdLandPriceAttr", { pnu: base.pnu, numOfRows: 30, pageNo: 1 }).then(function (r) {
        var arr = r && r.indvdLandPrices && r.indvdLandPrices.field;
        if (Array.isArray(arr) && arr.length) {
          arr.sort(function (a, b) { return Number(b.stdrYear || 0) - Number(a.stdrYear || 0); });
          var v = parseFloat(arr[0].pblntfPclnd) || 0;
          if (v > 0 && !S.jiga) { S.jiga = v; S.jigaYear = String(arr[0].stdrYear || ""); }
        }
      }).catch(function () {});

      var useP = vwNed("getLandUseAttr", { pnu: base.pnu, numOfRows: 40, pageNo: 1 }).then(function (r) {
        var arr = r && r.landUses && r.landUses.field;
        var seen = {}, out = [];
        (arr || []).forEach(function (x) {
          var nm = x.prposAreaDstrcCodeNm || "";
          if (!nm) return;
          var key = nm + "|" + (x.cnflcAtNm || "");
          if (seen[key]) return;
          seen[key] = 1;
          out.push({ name: nm, flag: x.cnflcAtNm || "", code: x.prposAreaDstrcCode || "", date: x.lastUpdtDt || "" });
        });
        S.designations = out;
        S.dgu = out.filter(function (d) { return /지구단위계획/.test(d.name); });
      }).catch(function () {});

      var bldgP = vwData({
        data: "LT_C_BLDGINFO", geomFilter: "POINT(" + base.lng + " " + base.lat + ")",
        size: 5, page: 1, geometry: "false", attribute: "true"
      }).then(function (r) {
        var arr = feats(r);
        if (arr.length) {
          arr.sort(function (a, b) {
            return (parseFloat((b.properties && b.properties.totalarea) || 0)) -
              (parseFloat((a.properties && a.properties.totalarea) || 0));
          });
          var p = arr[0].properties || {};
          S.bldg = {
            ba: parseFloat(p.totalarea) || 0,
            yb: parseInt(String(p.useapr_day || "").slice(0, 4), 10) || 0,
            fl: (parseInt(p.ugrnd_flr, 10) || 0) + "/" + (parseInt(p.grnd_flr, 10) || 0),
            nm: p.bld_nm || ""
          };
        }
      }).catch(function () {});

      return Promise.all([ringP, laP, priceP, useP, bldgP]);
    }).then(function () {
      if (!S.la && S.ring.length) {
        var lat0 = S.ring[0][1], lng0 = S.ring[0][0];
        S.la = areaOf(project(S.ring, lat0, lng0));
      }
      if (!S.ring.length) throw new Error("필지 경계를 불러오지 못했습니다. 다른 주소로 시도해 주세요.");
      return loadDistricts();
    }).then(function () {
      if (!S.params || S.paramsAddr !== S.addr) {
        S.params = defaultParams();
        S.paramsAddr = S.addr;
        S.floor = 1;
      }
      S.ready = true;
      setStatus("");
      renderAll(true);
    }).catch(function (e) {
      setStatus((e && e.message ? e.message : "조회에 실패했습니다.") + " 주소를 다시 확인해 주세요.", "err");
    });
  }

  function loadDistricts() {
    FOOT_CACHE = {};
    var lat0 = S.ring[0][1], lng0 = S.ring[0][0];
    S.localPoly = project(S.ring, lat0, lng0);
    var b = bbox(S.ring);
    var siteArea = S.la || areaOf(S.localPoly);
    var zoneNames = S.designations.filter(function (d) {
      return ZONE[d.name] || /지역$/.test(d.name);
    }).map(function (d) { return d.name; });

    function fallback() {
      var name = zoneNames[0] || "용도지역 미확인";
      var z = ZONE[name] || { bcr: 50, far: 250 };
      S.districts = [{ name: name, area: siteArea, bcr: z.bcr, far: z.far, ratio: 1 }];
      S.districtApprox = true;
      return;
    }

    return vwData({
      data: "LT_C_UQ111", geomFilter: "BOX(" + b[0] + "," + b[1] + "," + b[2] + "," + b[3] + ")",
      size: 12, page: 1, geometry: "true", attribute: "true"
    }).then(function (r) {
      var fs = feats(r);
      if (!fs.length || !window.polygonClipping) { fallback(); return; }
      var localSite = S.localPoly;
      var byName = {};
      fs.forEach(function (f) {
        var pr = f.properties || {};
        var nm = pr.uname || pr.uq111_nm || "";
        if (!ZONE[nm]) return;
        var rings = polyRingsOf(f).map(function (ring) { return project(ring, lat0, lng0); });
        if (!rings.length) return;
        (byName[nm] = byName[nm] || []).push(rings);
      });
      var acc = [];
      Object.keys(byName).forEach(function (nm) {
        var polys = byName[nm];
        var merged;
        try {
          merged = polys.length > 1 ? window.polygonClipping.union.apply(null, polys) : polys[0];
        } catch (e) { merged = polys[0]; }
        var inter = null;
        try { inter = window.polygonClipping.intersection([localSite], merged); } catch (e) { inter = null; }
        if (!inter) return;
        var a = multiPolyArea(inter);
        if (a > 1) acc.push({ name: nm, area: a });
      });
      var total = acc.reduce(function (s, x) { return s + x.area; }, 0);
      if (!acc.length || total <= 0) { fallback(); return; }
      var k = siteArea / total;
      acc.forEach(function (x) { x.area = x.area * k; });
      acc.sort(function (a, b2) { return b2.area - a.area; });
      S.districts = acc.map(function (x) {
        var z = ZONE[x.name];
        return { name: x.name, area: x.area, bcr: z.bcr, far: z.far, ratio: x.area / siteArea };
      });
      S.districtApprox = false;
    }).catch(function () { fallback(); });
  }

  /* ---------------- 파라미터 ---------------- */
  function profileOf() {
    return MAIN_USE[(S.params && S.params.mainUse) || S.mainUse || "mixed"] || MAIN_USE.mixed;
  }
  function zoneSrc() { return S.basis === "legal" ? ZONE : SEOUL_ZONE; }
  function zoneRow(name) {
    var z = zoneSrc()[name];
    if (!z) z = ZONE[name] || SEOUL_ZONE[name] || { bcr: 50, far: 250 };
    return z;
  }
  function zoneLimits() {
    return (S.districts || []).map(function (d) {
      var z = zoneRow(d.name);
      return { name: d.name, area: d.area, ratio: d.ratio, bcr: z.bcr, far: z.far };
    });
  }
  function weightedLimits() {
    var A = S.la || 0, far = 0, bcr = 0;
    var arr = zoneLimits();
    if (!arr.length) return { far: 250, bcr: 50 };
    var sum = 0;
    arr.forEach(function (d) { sum += d.area || 0; });
    arr.forEach(function (d) {
      var w = A > 0 ? (d.area || 0) / A : (sum > 0 ? (d.area || 0) / sum : 1 / arr.length);
      far += d.far * w; bcr += d.bcr * w;
    });
    return { far: Math.round(far * 100) / 100, bcr: Math.round(bcr * 100) / 100 };
  }
  function basisLabel() {
    return S.basis === "legal" ? "국토법 법정 상한" : S.basis === "district" ? "지구단위계획 직접입력" : "서울시 조례";
  }
  function lawHintText() {
    var p = S.params;
    if (!p) return "";
    if (S.basis === "district") return "지구단위계획 결정값 " + n2(p.farLimit) + "% / " + n2(p.bcrLimit) + "%를 적용 중입니다. 기준·허용·상한 중 입력한 값이 우선합니다.";
    return basisLabel() + " 가중평균 " + n2(p.farBase) + "% / " + n2(p.bcrBase) + "%. 지구단위계획·정비구역·역세권 완화값이 있으면 직접 입력하세요.";
  }
  function dguInside() {
    var seen = {}, out = [];
    (S.dgu || []).forEach(function (d) {
      if (d.flag === "접함") return;
      if (seen[d.name]) return;
      seen[d.name] = 1; out.push(d);
    });
    return out;
  }
  function dguNear() {
    return (S.dgu || []).some(function (d) { return d.flag === "접함"; });
  }
  function floorUsesFor(key, n) {
    var u = MAIN_USE[key] || MAIN_USE.mixed;
    return u.uses(Math.max(1, n || 1));
  }
  function plannedFarArea(p) {
    var A = S.la || 0, foot = A * p.bcrLimit / 100;
    var low = clamp(p.lowZone, 1, Math.max(1, p.floors));
    return low * foot + Math.max(0, p.floors - low) * foot * p.upperRatio / 100;
  }
  function saleFromProfile(u, p) {
    return Math.round(pyeong(plannedFarArea(p)) * u.sale / 10000);
  }
  function fitFloors(p) {
    var A = S.la || 0;
    if (!A) return;
    var foot = A * p.bcrLimit / 100;
    var upper = foot * p.upperRatio / 100;
    var low = clamp(p.lowZone, 1, 40);
    var target = (p.farLimit / 100) * A;
    if (upper <= 0) { p.floors = 2; return; }
    var n = low + Math.max(0, target - low * foot) / upper;
    p.floors = clamp(Math.round(n), 2, 40);
    var farAt = function (k) { return (low * foot + Math.max(0, k - low) * upper) / A * 100; };
    var guard = 0;
    while (farAt(p.floors) > p.farLimit + 0.05 && p.floors > 2 && guard++ < 40) p.floors -= 1;
  }
  function applyProfile(key) {
    var p = S.params, u = MAIN_USE[key];
    if (!p || !u) return;
    p.mainUse = key;
    S.mainUse = key;
    p.f1Height = u.f1; p.floorHeight = u.fh;
    p.b1Height = u.b1; p.b2Height = u.b2;
    p.coreType = u.coreType; p.coreOverride = 0;
    p.lowZone = u.low; p.upperRatio = u.upper; p.basementRatio = u.basement;
    p.biz.unit = u.cost;
    p.biz.sellAuto = true;
    fitFloors(p);
    p.uses = floorUsesFor(key, p.floors);
    p.biz.sell = saleFromProfile(u, p);
  }
  function applyBasis(b) {
    S.basis = b;
    var p = S.params;
    if (!p) return;
    if (b === "district") {
      if (S.plan.base > 0) p.farBase = S.plan.base;
      if (S.plan.bcr > 0) p.bcrBase = S.plan.bcr;
      if (S.plan.cap > 0) p.farLimit = S.plan.cap;
      else if (S.plan.allow > 0) p.farLimit = S.plan.allow;
      else if (S.plan.base > 0) p.farLimit = S.plan.base;
      if (S.plan.bcr > 0) p.bcrLimit = S.plan.bcr;
    } else {
      var w = weightedLimits();
      p.farBase = w.far; p.bcrBase = w.bcr;
      p.farLimit = w.far; p.bcrLimit = w.bcr;
    }
    fitFloors(p);
    p.uses = floorUsesFor(p.mainUse || "mixed", p.floors);
  }

  function defaultParams() {
    var p = {
      mainUse: "mixed",
      floors: 6,
      basement: 2,
      farLimit: 250,
      bcrLimit: 50,
      farBase: 250,
      bcrBase: 50,
      f1Height: 4.8,
      floorHeight: 3.9,
      b1Height: 4.0,
      b2Height: 3.6,
      lowZone: 2,
      upperRatio: 82,
      basementRatio: 84,
      coreType: "large",
      corePos: "SE",
      coreOverride: 0,
      parkMode: "auto",
      parkStandard: "general",
      uses: [],
      biz: {
        buy: 0, unit: 1450, sell: 0, loan: 0, rate: 5.0, months: 24,
        taxBuy: 4.6, broker: 1.1, taxNew: 3.16, reserve: 5, sellCost: 1.0, lift: 1.8,
        useTaxBuy: true, useTaxNew: true, useBroker: true, sellAuto: true
      }
    };
    var w = weightedLimits();
    p.farBase = w.far; p.bcrBase = w.bcr;
    p.farLimit = w.far; p.bcrLimit = w.bcr;
    S.mainUse = p.mainUse;
    fitFloors(p);
    p.uses = floorUsesFor("mixed", p.floors);
    p.biz.sell = saleFromProfile(MAIN_USE.mixed, p);
    return p;
  }

  /* ---------------- 계산 ---------------- */
  function compute() {
    var p = S.params, A = S.la || 0;
    var out = { A: A, warnings: [] };
    if (!A) return out;

    var bcrLimit = p.bcrLimit, farLimit = p.farLimit;
    var foot = A * bcrLimit / 100;                  // 1층(기준층) 건축면적
    var upperF = foot * p.upperRatio / 100;
    var floors = p.floors, lowF = clamp(p.lowZone, 1, Math.max(1, floors));

    var floorAreas = [];
    for (var f = 1; f <= floors; f++) {
      floorAreas.push(f <= lowF ? foot : upperF);
    }
    out.floorPolys = floorAreas.map(function (a) { return footprintPoly(S.localPoly, a); });
    var farArea = floorAreas.reduce(function (s, x) { return s + x; }, 0);
    var far = A > 0 ? farArea / A * 100 : 0;

    var baseFloorArea = A * p.basementRatio / 100;
    var bAreas = [];
    for (var b = 1; b <= p.basement; b++) bAreas.push(baseFloorArea);
    var bTotal = bAreas.reduce(function (s, x) { return s + x; }, 0);

    // 코어 (용도별 코어율)
    var prof = profileOf();
    var ct = CORE_TYPES[p.coreType] || CORE_TYPES.normal;
    var coreFactor = prof ? prof.core : ct.factor;
    var coreMin = prof ? prof.coreMin : ct.min;
    var coreAuto = Math.max(coreMin, Math.round(foot * coreFactor));
    var core = p.coreOverride > 0 ? p.coreOverride : coreAuto;
    var coreTotal = core * floors;
    var netGround = Math.max(0, farArea - coreTotal);

    // 높이
    var hTop = p.f1Height + (floors - 1) * p.floorHeight;
    var hBot = (p.basement >= 1 ? p.b1Height : 0) + (p.basement >= 2 ? (p.basement - 1) * p.b2Height : 0);

    // 용도 배분 (층별)
    var uses = p.uses || [];
    var useAreas = {};
    floorAreas.forEach(function (a, i) {
      var u = uses[i] || "업무시설(사무소)";
      useAreas[u] = (useAreas[u] || 0) + a;
    });

    // 주차 산정 (서울시 주차장 설치 및 관리 조례 별표2)
    var need = 0, needDetail = [], dwellArea = 0;
    Object.keys(useAreas).forEach(function (u) {
      var item = USE_ITEM[u];
      if (item && item.dwell) { dwellArea += useAreas[u]; return; }
      var rate = USE_RATE[u] || 134;
      var c = useAreas[u] / rate;
      need += c;
      needDetail.push({ use: u, area: useAreas[u], rate: rate, rateTxt: rate + "㎡", count: c });
    });
    if (dwellArea > 0) {
      var dp = prof || MAIN_USE.mixed;
      var hhSize = dp.hh || 84.9, per = dp.hhPer || 1.0;
      var hh = Math.max(0, Math.floor(dwellArea * (dp.eff || 0.65) / hhSize));
      if (hh > 0) {
        var cD = hh * per;
        need += cD;
        needDetail.push({ use: (dp.dwellLabel || "주거") + " " + hh + "호실", area: dwellArea, rate: 0, rateTxt: hhSize + "㎡/호", count: cD });
      }
    }
    // 지하 근생·업무(추정) — 공동주택은 지하를 주차·부대시설로 사용
    var bUseArea = p.basement >= 1 ? baseFloorArea * 0.94 : 0;
    var bCom = !(prof && prof.dwellLabel === "공동주택");
    if (p.basement >= 1 && bCom) {
      var rateB = 134;
      need += bUseArea / rateB;
      needDetail.push({ use: "지하 근생·업무(추정)", area: bUseArea, rate: rateB, rateTxt: rateB + "㎡", count: bUseArea / rateB });
    }
    var needRaw = need;
    need = needRaw < 1 ? 0 : Math.floor(needRaw + 0.5);

    var park = (p.parkMode === "under" || p.parkMode === "machine") ? { stalls: [], rows: [] } : parkingPlan(foot > 0 ? footprintPoly(S.localPoly, foot) : S.localPoly);
    out.footPoly = foot > 0 ? footprintPoly(S.localPoly, foot) : S.localPoly;
    var groundStalls = park.stalls.length;
    var underSpace = p.basement * baseFloorArea * 0.9;
    var underCap = p.parkMode === "ground" ? 0 : Math.floor(underSpace / (p.parkMode === "machine" ? 24 : 40));
    var planTotal = groundStalls + underCap;

    out.foot = foot;
    out.upperF = upperF;
    out.floorAreas = floorAreas;
    out.farArea = farArea;
    out.far = far;
    out.farLimit = farLimit;
    out.farGap = farLimit - far;
    out.bcr = A > 0 ? foot / A * 100 : 0;
    out.bcrLimit = bcrLimit;
    out.bAreas = bAreas;
    out.bTotal = bTotal;
    out.total = farArea + bTotal;
    out.core = core;
    out.coreTotal = coreTotal;
    out.netGround = netGround;
    out.hTop = hTop;
    out.hBot = hBot;
    out.uses = uses.slice(0, floors);
    out.useAreas = useAreas;
    out.need = need;
    out.needRaw = needRaw;
    out.needDetail = needDetail;
    out.park = park;
    out.groundStalls = groundStalls;
    out.underCap = underCap;
    out.planTotal = planTotal;
    out.excess = Math.max(0, planTotal - need);
    out.short = Math.max(0, need - planTotal);

    if (far > farLimit + 0.05) out.warnings.push("용적률이 적용 상한(" + n2(farLimit) + "%)을 " + n2(far - farLimit) + "%p 초과했습니다.");
    if (out.short > 0) out.warnings.push("법정 주차 " + need + "대 중 " + out.short + "대가 부족합니다.");
    if (hTop > 60) out.warnings.push("높이 " + n1(hTop) + "m — 가로구역별 최고높이·일조·경관 심의 대상 여부를 확인하세요.");
    return out;
  }

  /* ---- 주차 배치 (대지 여유공간에 2.5×5.0m 구획, 6m 차로) ---- */
  function parkingPlan(footprint) {
    var poly = S.localPoly;
    var stalls = [], rows = [];
    if (!poly.length) return { stalls: stalls, rows: rows };
    // 주 방향 = 가장 긴 경계
    var best = null, bestLen = 0;
    for (var i = 0; i < poly.length; i++) {
      var a = poly[i], b = poly[(i + 1) % poly.length];
      var len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len > bestLen) { bestLen = len; best = [a, b]; }
    }
    if (!best) return { stalls: stalls, rows: rows };
    var dx = (best[1][0] - best[0][0]) / bestLen, dy = (best[1][1] - best[0][1]) / bestLen;
    var px = -dy, py = dx;
    function toUV(p) { return [p[0] * dx + p[1] * dy, p[0] * px + p[1] * py]; }
    function toXY(u, v) { return [u * dx + v * px, u * dy + v * py]; }
    var siteUV = poly.map(toUV);
    var footUV = (footprint || []).map(toUV);
    var b = bbox(siteUV);
    var set = 1.5, depth = 5.0, aisle = 6.0, pitch = depth + aisle;
    var num = 1, placed = [];
    var rows = [];
    function occupied(u, v, w) {
      for (var i = 0; i < placed.length; i++) {
        var q = placed[i];
        if (Math.abs((u + w / 2) - (q.uv[0] + q.uv[2] / 2)) < (w + q.uv[2]) / 2 - 0.05 &&
          Math.abs((v + depth / 2) - (q.uv[1] + q.uv[3] / 2)) < depth - 0.05) return true;
      }
      return false;
    }
    function fits(u, v, w) {
      var c1 = [u, v], c2 = [u + w, v], c3 = [u + w, v + depth], c4 = [u, v + depth];
      var ctr = [u + w / 2, v + depth / 2];
      if (!(pointInPoly(c1, siteUV) && pointInPoly(c2, siteUV) && pointInPoly(c3, siteUV) &&
        pointInPoly(c4, siteUV) && pointInPoly(ctr, siteUV))) return false;
      if (footUV.length) {
        if (pointInPoly(ctr, footUV) || pointInPoly(c1, footUV) || pointInPoly(c2, footUV) ||
          pointInPoly(c3, footUV) || pointInPoly(c4, footUV)) return false;
      }
      return !occupied(u, v, w);
    }
    var vLines = [], v;
    for (v = b[1] + set; v + depth <= b[3] - set; v += pitch) vLines.push(v);
    for (v = b[3] - set - depth; v >= b[1] + set; v -= pitch) vLines.push(v);
    vLines.forEach(function (vv) {
      var rowStalls = [];
      var uMin = 1e9, uMax = -1e9;
      [1, -1].forEach(function (dir) {
        var u = dir > 0 ? b[0] + set : b[2] - set - 2.5;
        var guard = 0;
        while (guard++ < 200) {
          var w = (placed.length === 0 && rowStalls.length === 0) ? 3.3 : 2.5;
          var uu = dir > 0 ? u : u - (w - 2.5);
          if (uu < b[0] + set - 0.01 || uu + w > b[2] - set + 0.01) break;
          if (fits(uu, vv, w)) {
            var xy = toXY(uu + w / 2, vv + depth / 2);
            var st = {
              n: num++, x: xy[0], y: xy[1], w: w, d: depth,
              ang: Math.atan2(dy, dx) * 180 / Math.PI,
              dis: placed.length === 0 && rowStalls.length === 0,
              uv: [uu, vv, w, depth]
            };
            placed.push(st); rowStalls.push(st);
            uMin = Math.min(uMin, uu); uMax = Math.max(uMax, uu + w);
            u += dir > 0 ? w : -w;
          } else {
            u += dir > 0 ? 2.5 : -2.5;
          }
        }
      });
      if (rowStalls.length && uMax - uMin > 6) {
        rows.push({
          aisleA: toXY(uMin + 1, vv + depth + 3),
          aisleB: toXY(uMax - 1, vv + depth + 3)
        });
      }
    });
    return { stalls: placed, rows: rows };
  }

  /* ---------------- 렌더 ---------------- */
  function renderAll(isNewParcel) {
    S.M = compute();
    if (isNewParcel) {
      renderLand();
      renderBuilding();
      renderReason();
      renderControls();
      $("#vs-title").textContent = S.addr || "필지를 선택하세요";
      $("#vs-sub").textContent = (S.districts.map(function (d) { return d.name; }).join(" · ") || "용도지역 미확인") +
        " · 대지 " + m2p(S.la) + (S.jimok ? " · " + S.jimok : "");
      var floorSlider = $("#vs-floor");
      floorSlider.max = S.params.floors;
      S.floor = Math.min(S.floor, S.params.floors) || 1;
      floorSlider.value = S.floor;
      var flbl = $("#vs-floor-lbl");
      if (flbl) flbl.textContent = S.floor + "F";
    }
    renderKpis();
    renderViewer();
    renderAreaTable();
    renderBiz();
    renderHistory();
    renderParamsSummary();
    renderPrintSummary();
    renderUsebar();
    renderNotices();
    syncBizInputs();
  }

  function renderKpis() {
    var M = S.M, box = $("#vs-kpis");
    if (!M || !S.ready) return;
    var farCls = M.far > M.farLimit + 0.05 ? "warn" : "";
    box.innerHTML =
      '<div class="vs-kpi"><span>대지면적</span><strong>' + m2p(M.A) + '</strong></div>' +
      '<div class="vs-kpi"><span>건축면적 (건폐율 ' + n2(M.bcr) + '%)</span><strong>' + m2p(M.foot) + '</strong></div>' +
      '<div class="vs-kpi"><span>연면적 (지상+지하)</span><strong>' + m2p(M.total) + '</strong></div>' +
      '<div class="vs-kpi ' + farCls + '"><span>용적률 / 상한 ' + n2(M.farLimit) + '%</span><strong>' + n2(M.far) + '%</strong></div>' +
      '<div class="vs-kpi"><span>규모</span><strong>지상 ' + S.params.floors + '층 · 지하 ' + S.params.basement + '층</strong></div>' +
      '<div class="vs-kpi ' + (M.short > 0 ? "warn" : "") + '"><span>주차 계획 / 필요</span><strong>' + M.planTotal + ' / ' + M.need + '대</strong></div>';
  }

  function renderParamsSummary() {
    var M = S.M;
    if (!M) return;
    $("#vs-params-sum").textContent = esc(profileOf().short) + " · 지상 " + S.params.floors + "F · 지하 " + S.params.basement + "F · " + n2(M.far) + "%";
  }

  /* ---- 상단 용도 바 · 경고 ---- */
  function renderUsebar() {
    var sel = $("#vs-mainuse");
    var meta = $("#vs-usebar-meta");
    if (!sel || !meta) return;
    if (!sel.options.length) {
      sel.innerHTML = MAIN_USE_ORDER.map(function (k) {
        return '<option value="' + k + '">' + esc(MAIN_USE[k].label) + '</option>';
      }).join("");
    }
    var p = S.params;
    sel.disabled = !S.ready;
    if (p) sel.value = p.mainUse || "mixed";
    if (!p || !S.ready) {
      meta.innerHTML = '<span>용도를 고르면 층고·코어·매스·주차·단가가 함께 바뀝니다</span>';
      return;
    }
    var prof = profileOf();
    meta.innerHTML =
      '<span>' + esc(prof.short) + ' 기준</span>' +
      '<span>1F ' + n1(p.f1Height) + 'm · 기준층 ' + n1(p.floorHeight) + 'm</span>' +
      '<span>코어 ' + n1(prof.core * 100) + '%</span>' +
      '<span>' + esc(prof.park) + '</span>' +
      '<span>지상 ' + p.floors + 'F</span>';
    var sw = $("#vs-legend-floor");
    if (sw) sw.style.background = "#" + ("000000" + prof.c3d.toString(16)).slice(-6);
  }

  function useZoneWarnings() {
    var p = S.params;
    if (!p || !S.ready) return [];
    var out = [], key = p.mainUse || "mixed";
    var zones = (S.districts || []).map(function (d) { return d.name; });
    function has(re) { return zones.some(function (z) { return re.test(z); }); }
    var commercial = has(/상업지역/), exclusive = has(/전용주거지역/);
    if (key === "housing") {
      if (commercial) out.push("상업지역 내 공동주택은 단독 건축이 불가하고 주거외 용도 20%(심의 시 10%) 이상을 섞은 주거복합만 가능합니다. 주거용 용적률은 400% 이하(임대주택 추가 확보 시 600% 이하)입니다.");
      if (exclusive) out.push("전용주거지역은 공동주택 위주 용도지역입니다. 건폐율·용적률·높이는 지구단위계획과 일조 기준을 함께 확인하세요.");
    }
    if (key !== "housing" && exclusive) out.push("제1·2종전용주거지역은 근린생활·업무·판매·숙박시설 건축이 원칙적으로 제한됩니다(일부 근생 예외). 용도지역 건축 가능 여부를 먼저 확인하세요.");
    if (key === "hotel" && has(/주거지역/)) out.push("숙박시설은 주거지역에서 원칙적으로 건축할 수 없습니다(관광숙박업 등 별도 요건).");
    if (has(/녹지지역|관리지역|농림지역|자연환경보전지역/)) out.push("녹지·관리지역은 건축 가능 용도와 규모가 크게 제한됩니다. 토지이용계획을 먼저 확인하세요.");
    if (S.dgu && dguInside().length) out.push("지구단위계획구역 지정 필지입니다. 기준·허용·상한 용적률과 건폐율을 [법규] 탭의 ‘지구단위 직접입력’에 넣어 확인하세요.");
    else if (dguNear()) out.push("지구단위계획구역 경계에 접한(접함) 필지입니다. 구역 편입·저촉 여부와 건폐율·용적률을 토지이용계획에서 확인하세요.");
    return out;
  }

  function renderNotices() {
    var box = $("#vs-notice");
    if (!box) return;
    var list = useZoneWarnings();
    if (!S.ready) { box.hidden = true; box.innerHTML = ""; return; }
    var di = dguInside();
    var dguHtml = di.length
      ? '<span class="vs-flag">지구단위계획구역 지정</span>'
      : (dguNear() ? '<span class="vs-flag soft">지구단위계획구역 인접</span>' : '');
    var prof = profileOf();
    box.hidden = false;
    box.innerHTML =
      '<div class="vs-notice-line">' + dguHtml + '<span class="vs-flag soft">' + esc(prof.label) + '</span><span class="vs-flag soft">' + esc(basisLabel()) + ' ' + n2(S.params.farLimit) + '%</span></div>' +
      (list.length ? '<ul class="vs-notice-list">' + list.map(function (t) {
        return '<li><b>확인</b>' + esc(t) + '</li>';
      }).join("") + '</ul>' : '');
  }

  function syncBizInputs() {
    var b = S.params && S.params.biz;
    if (!b) return;
    var u = $("#biz-unit");
    if (u && document.activeElement !== u) u.value = b.unit;
    var s = $("#biz-sell");
    if (s && document.activeElement !== s) s.value = (b.sell || "");
  }

  function renderLand() {
    var box = $("#vs-panel-land");
    var rows = [
      ["지번", esc(S.addr || "-")],
      ["PNU", esc(S.pnu)],
      ["공부 대지면적", m2p(S.la)],
      ["지목", esc(S.jimok || "-")],
      ["개별공시지가", S.jiga ? n0(S.jiga) + "원/㎡" + (S.jigaYear ? " (" + S.jigaYear + ")" : "") : "-"],
      ["공시지가 기준 평가액", S.jiga ? eok(S.jiga * S.la / 10000) : "-"],
      ["기존 건물", S.bldg ? [S.bldg.ba ? m2p(S.bldg.ba) : null, S.bldg.yb ? S.bldg.yb + "년" : null, S.bldg.fl && S.bldg.fl !== "0/0" ? (function () { var a = S.bldg.fl.split("/"); return "지상 " + a[1] + "층·지하 " + a[0] + "층"; })() : null].filter(Boolean).join(" · ") || "-" : "-"]
    ];
    var zoneHtml = zoneLimits().map(function (d) {
      return '<div class="vs-zone"><em>' + n1(pyeong(d.area)) + '평</em><b>' + esc(d.name) + '</b>' +
        '<span>' + n0(d.area) + '㎡ · 건폐율 ' + d.bcr + '% · 용적률 ' + d.far + '% (' + esc(basisLabel()) + ')</span></div>';
    }).join("") || '<div class="vs-note">용도지역 정보를 확인하지 못했습니다.</div>';

    var desig = (S.designations || []).filter(function (d) {
      return d.name && !/^도시지역$/.test(d.name);
    }).map(function (d) {
      var cls = d.flag === "저촉" ? "touch" : "in";
      return '<div class="vs-desig"><div><b>' + esc(d.name) + '</b> <span>' + esc(d.date) + '</span></div>' +
        '<span class="vs-pill ' + cls + '">' + esc(d.flag || "-") + '</span></div>';
    }).join("");

    box.innerHTML =
      '<div class="vs-def"><dt>구성 필지</dt><dd>1필지</dd></div>' +
      rows.map(function (r, i) {
        return '<div class="vs-def"><dt>' + r[0] + '</dt><dd class="' + (i === 1 ? "sm" : "") + '">' + r[1] + '</dd></div>';
      }).join("") +
      '<div class="vs-sec-title">용도지역 · 편입 면적</div>' + zoneHtml +
      (S.districtApprox ? '<p class="vs-note">용도지역별 면적 배분을 확인하지 못해 전체 대지를 대표 용도지역으로 계산했습니다.</p>' :
        '<p class="vs-note">용도지역별 면적은 VWorld 용도지역 도형과 필지 경계의 교차 면적입니다. 건폐율·용적률은 ' + esc(basisLabel()) +
        ' 기준 면적 가중평균이며, 지구단위계획·정비구역이 더 낮게 정하면 [법규] 탭에서 바꾸세요.</p>') +
      '<div class="vs-sec-title">용도지구 · 구역 · 기타 지정</div>' +
      (desig || '<div class="vs-note">지정 내역이 없습니다.</div>') +
      '<p class="vs-note">출처: VWorld 토지이용계획 속성 · ‘포함/저촉’은 원문 표기 그대로입니다.</p>';
  }

  function renderBuilding() {
    var M = S.M, box = $("#vs-panel-building");
    if (!M) return;
    var coreName = (CORE_TYPES[S.params.coreType] || CORE_TYPES.normal);
    var useTxt = Object.keys(M.useAreas).map(function (u) {
      return u + " " + n0(pyeong(M.useAreas[u])) + "평";
    }).join(" · ");
    box.innerHTML =
      '<div class="vs-eyebrow">BUILDING</div>' +
      '<div class="vs-sec-title" style="margin-top:4px">신축 계획 개요</div>' +
      '<div class="vs-def"><dt>계획 용도</dt><dd>' + esc(profileOf().label) + '</dd></div>' +
      '<div class="vs-def"><dt>전용률(가정)</dt><dd>' + Math.round(profileOf().eff * 100) + '% · 코어율 ' + n1(profileOf().core * 100) + '%</dd></div>' +
      '<div class="vs-def"><dt>계획 상태</dt><dd>' + (M.warnings.length ? "확인 필요 " + M.warnings.length + "건" : "상한 이내") + '</dd></div>' +
      '<div class="vs-def"><dt>층수</dt><dd>지상 ' + S.params.floors + '층 / 지하 ' + S.params.basement + '층</dd></div>' +
      '<div class="vs-def"><dt>건축면적</dt><dd>' + m2p(M.foot) + '</dd></div>' +
      '<div class="vs-def"><dt>용적률 산정면적</dt><dd>' + m2p(M.farArea) + '</dd></div>' +
      '<div class="vs-def"><dt>전체 연면적</dt><dd>' + m2p(M.total) + '</dd></div>' +
      '<div class="vs-def"><dt>전용(추정)</dt><dd>' + m2p(M.netGround) + '</dd></div>' +
      '<div class="vs-def"><dt>지상 코어</dt><dd>' + m2p(M.coreTotal) + ' (층당 ' + n0(M.core) + '㎡)</dd></div>' +
      '<div class="vs-def"><dt>건폐율 / 용적률</dt><dd>' + n2(M.bcr) + '% / ' + n2(M.far) + '%</dd></div>' +
      '<div class="vs-def"><dt>높이</dt><dd>' + n1(M.hTop) + 'm / 지하 ' + n1(M.hBot) + 'm</dd></div>' +
      '<div class="vs-def"><dt>주차</dt><dd>지상 ' + M.groundStalls + ' / 지하 ' + M.underCap + ' · 총 ' + M.planTotal + '대</dd></div>' +
      '<div class="vs-def"><dt>코어 구성</dt><dd>' + esc(coreName.name) + '</dd></div>' +
      '<div class="vs-sec-title">계획 용도 구성</div>' +
      '<p class="vs-note" style="margin-top:0">' + esc(useTxt || "-") + '</p>' +
      '<p class="vs-note">전용·공용 구분은 코어와 주차 배치를 반영한 개략값이며 구조·설비는 미정입니다.</p>';
  }

  function renderReason() {
    var M = S.M, box = $("#vs-panel-reason");
    if (!M) return;
    var gap = M.farGap;
    var list = [];
    list.push((gap > 0.5
      ? "용적률 상한까지 " + n0(gap / 100 * M.A) + "㎡(" + n1(pyeong(gap / 100 * M.A)) + "평) 여유가 있습니다."
      : gap < -0.5
        ? "상한을 " + n0(-gap / 100 * M.A) + "㎡(" + n1(pyeong(-gap / 100 * M.A)) + "평) 초과했습니다. 층수·기준층 면적을 줄이세요."
        : "상한과 거의 같습니다."));
    list.push("1층 층고 " + n1(S.params.f1Height) + "m·일반층 " + n1(S.params.floorHeight) + "m → 지상 높이 " + n1(M.hTop) + "m.");
    list.push("지하 바닥 비율 " + S.params.basementRatio + "% → 지하 층당 " + n0(M.bAreas[0] || 0) + "㎡.");
    if (M.warnings.length) {
      list = list.concat(M.warnings);
    } else {
      list.push("입력 조건 기준 상한·주차를 모두 충족합니다.");
    }
    box.innerHTML =
      '<div class="vs-eyebrow">PROPOSAL</div>' +
      '<div class="vs-sec-title" style="margin-top:4px">산정 근거</div>' +
      '<div class="vs-gauge">' +
        '<div><span>용적률 상한</span><strong>' + n2(M.farLimit) + '%</strong><em>현재 ' + n2(M.far) + '%</em>' +
          '<div class="vs-meter"><i class="' + (M.far > M.farLimit + .05 ? "over" : M.far > M.farLimit - 1 ? "warn" : "") + '" style="width:' + clamp(M.far / Math.max(1, M.farLimit) * 100, 0, 100) + '%"></i></div></div>' +
        '<div><span>건폐율 상한</span><strong>' + n2(M.bcrLimit) + '%</strong><em>현재 ' + n2(M.bcr) + '%</em>' +
          '<div class="vs-meter"><i style="width:' + clamp(M.bcr / Math.max(1, M.bcrLimit) * 100, 0, 100) + '%"></i></div></div>' +
      '</div>' +
      '<div class="vs-sec-title">검토 메모</div>' +
      '<ul style="margin:0;padding-left:16px;font-size:11.5px;line-height:1.65;color:var(--fc-label)">' +
        list.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join("") +
      '</ul>' +
      '<div class="vs-sec-title">주차 산정 내역</div>' +
      '<div class="vs-table-wrap"><table class="vs-table" style="min-width:0"><thead><tr><th>용도</th><th>면적(㎡)</th><th>기준</th><th>필요(대)</th></tr></thead><tbody>' +
        M.needDetail.map(function (d) {
          return '<tr><td>' + esc(d.use) + '</td><td>' + n0(d.area) + '</td><td>' + esc(d.rateTxt || (d.rate + "㎡")) + '</td><td>' + n1(d.count) + '</td></tr>';
        }).join("") +
        '<tr class="sum"><td>합계</td><td>' + n0(M.needDetail.reduce(function (s, d) { return s + d.area; }, 0)) + '</td><td>-</td><td>' + M.need + '</td></tr>' +
      '</tbody></table></div>' +
      '<p class="vs-note">주차대수는 서울시 주차장 설치 및 관리 조례 별표2 기준입니다. 소수점 0.5 이상을 1대로 보고(합계 ' + n1(M.needRaw) + '대 → ' + M.need + '대), 주거는 세대·호실 기준으로 산정했습니다. 설치제한지역·역세권 완화·주차상한제·기계식 인정특례는 별도 확인이 필요합니다.</p>';
  }

  /* ---- 시뮬레이션 조건 ---- */
  function renderControls() {
    var p = S.params, M = S.M || { floorAreas: [], foot: 0, core: 0, hTop: 0, hBot: 0, planTotal: 0, groundStalls: 0, underCap: 0, need: 0, short: 0, park: { stalls: [] } };
    /* 규모 */
    $("#vs-panel-scale").innerHTML =
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>지상 층수</span><b id="lbl-floors">' + p.floors + '층</b></div>' +
        '<input type="range" class="vs-range" id="in-floors" min="1" max="40" value="' + p.floors + '">' +
        '<div class="vs-ctl-hint">1층 층고와 일반층 층고로 지상 높이를 계산합니다.</div></div>' +
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>지하 층수</span><b id="lbl-basement">' + p.basement + '층</b></div>' +
        '<input type="range" class="vs-range" id="in-basement" min="0" max="6" value="' + p.basement + '"></div>' +
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>용적률 상한</span><b><span id="lbl-far">' + n2(p.farLimit) + '</span>%</b></div>' +
        '<input type="range" class="vs-range" id="in-far" min="50" max="1500" step="0.01" value="' + p.farLimit + '">' +
        '<div class="vs-ctl-hint">기본값은 ' + esc(basisLabel()) + ' 용도지역 상한의 면적 가중평균(' + n2(p.farBase) + '%)입니다. [법규] 탭에서 기준을 바꾸거나 직접 입력하세요.</div></div>' +
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>건폐율 상한</span><b><span id="lbl-bcr">' + n2(p.bcrLimit) + '</span>%</b></div>' +
        '<input type="range" class="vs-range" id="in-bcr" min="10" max="90" step="0.01" value="' + p.bcrLimit + '">' +
        '<div class="vs-ctl-hint">기본값은 ' + esc(basisLabel()) + ' 상한 가중평균(' + n2(p.bcrBase) + '%)입니다.</div></div>' +
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>저층 넓게 쓰기</span></div>' +
        '<div class="vs-seg" data-seg="lowZone">' +
          [1, 2, 3].map(function (n) { return '<button type="button" data-v="' + n + '" class="' + (p.lowZone === n ? "on" : "") + '">' + (n === 1 ? "1층만" : "1~" + n + "층") + '</button>'; }).join("") +
        '</div>' +
        '<div class="vs-ctl-hint">선택한 층까지 건폐율만큼 넓게(리테일 등) 쓰고, 그 위층은 아래 비율을 적용합니다.</div></div>' +
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>위층 바닥 비율</span><b id="lbl-upper">' + p.upperRatio + '%</b></div>' +
        '<input type="range" class="vs-range" id="in-upper" min="40" max="100" step="1" value="' + p.upperRatio + '">' +
        '<div class="vs-ctl-hint">1층 바닥 대비 위층 면적입니다. 100%면 전 층 동일 면적입니다.</div></div>' +
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>지하 바닥 비율</span><b id="lbl-bratio">' + p.basementRatio + '%</b></div>' +
        '<input type="range" class="vs-range" id="in-bratio" min="50" max="100" step="1" value="' + p.basementRatio + '">' +
        '<div class="vs-ctl-hint">지하 층당 바닥면적을 대지면적 대비로 정합니다.</div></div>' +
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>빠른 비교</span></div>' +
        '<div class="vs-seg"><button type="button" data-preset="max">용적률 최대</button>' +
          '<button type="button" data-preset="minbase">지하 최소화</button>' +
          '<button type="button" data-preset="park">주차 우선</button></div></div>';

    /* 용도 */
    var prof = profileOf();
    var floorRows = [];
    for (var f = S.params.floors; f >= 1; f--) {
      var cur = p.uses[f - 1] || "업무시설(사무소)";
      floorRows.push('<div class="vs-def"><dt>' + f + 'F · ' + n1(pyeong(M.floorAreas[f - 1] || 0)) + '평</dt>' +
        '<dd style="flex:1;text-align:right"><select data-use="' + f + '" class="vs-use-sel" style="height:28px;border:1px solid var(--line);border-radius:6px;font-size:11px;max-width:150px">' +
        USE_LIST.map(function (u) { return '<option value="' + esc(u.k) + '"' + (u.k === cur ? " selected" : "") + '>' + esc(u.k) + '</option>'; }).join("") +
        '</select></dd></div>');
    }
    $("#vs-panel-use").innerHTML =
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>주 용도</span><b>' + esc(prof.short) + '</b></div>' +
        '<select id="in-mainuse" class="vs-bigsel">' +
          MAIN_USE_ORDER.map(function (k) {
            return '<option value="' + k + '"' + ((p.mainUse || "mixed") === k ? " selected" : "") + '>' + esc(MAIN_USE[k].label) + '</option>';
          }).join("") +
        '</select>' +
        '<div class="vs-ctl-hint">용도를 바꾸면 층고·코어율·위층 바닥비율·주차기준·공사비·매각단가가 함께 바뀌고 층수를 상한에 맞춰 다시 계산합니다.</div></div>' +
      '<div class="vs-use-kv">' +
        '<div><span>1F 층고</span><b>' + n1(p.f1Height) + 'm</b></div>' +
        '<div><span>기준층 층고</span><b>' + n1(p.floorHeight) + 'm</b></div>' +
        '<div><span>코어율</span><b>' + n1(prof.core * 100) + '%</b></div>' +
        '<div><span>위층 바닥비</span><b>' + p.upperRatio + '%</b></div>' +
        '<div><span>전용률</span><b>' + Math.round(prof.eff * 100) + '%</b></div>' +
        '<div><span>주차기준</span><b style="font-size:10px">' + esc(prof.park) + '</b></div>' +
      '</div>' +
      '<p class="vs-note" style="margin-top:0">기본 가정: 공사비 ' + n0(prof.cost) + '만원/평 · 매각 ' + n0(prof.sale) + '만원/평 · 임대 ' + esc(prof.rent) + ' (사업수지에서 수정)</p>' +
      '<div class="vs-sec-title">층별 용도</div>' + floorRows.join("") +
      '<p class="vs-note">용도는 임대·분양 가정입니다. 실제 허용 용도는 용도지역·지구단위계획에서 확인하세요.</p>';

    /* 법규 */
    var zl = zoneLimits();
    var dguList = dguInside();
    var dguNearOnly = !dguList.length && dguNear();
    var planFields = S.basis === "district" ? (
      '<div class="vs-row" style="margin-top:6px">' +
        '<div class="vs-field"><label>기준용적률 <span class="unit">%</span></label><input type="number" id="in-plan-base" step="1" value="' + (S.plan.base || "") + '" placeholder="예 350"></div>' +
        '<div class="vs-field"><label>허용용적률 <span class="unit">%</span></label><input type="number" id="in-plan-allow" step="1" value="' + (S.plan.allow || "") + '" placeholder="예 400"></div>' +
        '<div class="vs-field"><label>상한용적률 <span class="unit">%</span></label><input type="number" id="in-plan-cap" step="1" value="' + (S.plan.cap || "") + '" placeholder="예 440"></div>' +
      '</div>' +
      '<div class="vs-row" style="margin-top:6px">' +
        '<div class="vs-field"><label>건폐율 <span class="unit">%</span></label><input type="number" id="in-plan-bcr" step="0.5" value="' + (S.plan.bcr || "") + '" placeholder="예 52.46"></div>' +
      '</div>' +
      '<div class="vs-ctl-hint">지구단위계획 결정값을 입력하면 즉시 적용됩니다. 상한이 없으면 허용 → 기준 순서로 적용합니다.</div>'
    ) : "";
    $("#vs-panel-law").innerHTML =
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>적용 기준</span><b>' + esc(basisLabel()) + '</b></div>' +
        '<div class="vs-seg" data-seg="basis">' +
          '<button type="button" data-v="seoul" class="' + (S.basis === "seoul" ? "on" : "") + '">서울시 조례 기본</button>' +
          '<button type="button" data-v="legal" class="' + (S.basis === "legal" ? "on" : "") + '">국토법 법정 상한</button>' +
          '<button type="button" data-v="district" class="' + (S.basis === "district" ? "on" : "") + '">지구단위 직접입력</button>' +
        '</div>' +
        (dguList.length ? '<div class="vs-dgu-line"><b>지구단위계획구역 지정 필지</b><span>' + dguList.map(function (d) { return esc(d.name) + ' · ' + esc(d.flag || "-") + ' · ' + esc(d.date || ""); }).join(" / ") + '</span></div>' : (dguNearOnly ? '<div class="vs-dgu-line"><b>지구단위계획구역 인접(접함)</b><span>필지가 구역 경계에 닿아 있습니다. 구역 편입 여부를 확인하세요.</span></div>' : '')) +
        planFields +
      '</div>' +
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>적용 상한</span><b id="lbl-applied">' + n2(p.farLimit) + '% / ' + n2(p.bcrLimit) + '%</b></div>' +
        '<div class="vs-row">' +
          '<div class="vs-field"><label>용적률 <span class="unit">%</span></label><input type="number" id="in-far-n" value="' + p.farLimit + '" step="0.5"></div>' +
          '<div class="vs-field"><label>건폐율 <span class="unit">%</span></label><input type="number" id="in-bcr-n" value="' + p.bcrLimit + '" step="0.5"></div>' +
        '</div>' +
        '<div class="vs-ctl-hint" id="lbl-law-hint">' + lawHintText() + '</div></div>' +
      '<div class="vs-sec-title">용도지역별 상한</div>' +
      '<div class="vs-table-wrap"><table class="vs-table vs-table-sm" style="min-width:0"><thead><tr><th>용도지역</th><th>면적(㎡)</th><th>서울조례<br>건폐/용적</th><th>법정<br>건폐/용적</th></tr></thead><tbody>' +
        zl.map(function (d) {
          var sl = SEOUL_ZONE[d.name] || { bcr: 0, far: 0 };
          var lg = ZONE[d.name] || { bcr: 0, far: 0 };
          return '<tr><td>' + esc(d.name) + '</td><td>' + n0(d.area) + '</td><td>' + sl.bcr + '% / ' + n0(sl.far) + '%</td><td>' + lg.bcr + '% / ' + n0(lg.far) + '%</td></tr>';
        }).join("") + '</tbody></table></div>' +
      '<div class="vs-sec-title">확인 항목</div>' +
      '<div class="vs-ctl"><div class="vs-ctl-hint" style="font-size:11px">' +
        '· 가로구역별 최고높이 제한 · 정북 일조 · 건축선 후퇴<br>' +
        '· 지구단위계획(건폐·용적·높이·용도) · 주거복합 주거외 용도비율<br>' +
        '· 대공방어협조구역·과밀억제권역 등 중과·부담금<br>' +
        '· 토지거래허가구역 여부 (지정 내역 참조)' +
      '</div></div>' +
      '<div class="vs-sec-title">지정 내역</div>' +
      (S.designations.filter(function (d) { return !/^도시지역$/.test(d.name); }).map(function (d) {
        return '<div class="vs-desig"><b>' + esc(d.name) + '</b><span class="vs-pill ' + (d.flag === "저촉" ? "touch" : "in") + '">' + esc(d.flag || "-") + '</span></div>';
      }).join("") || '<div class="vs-note">지정 내역이 없습니다.</div>');

    /* 주차 */
    $("#vs-panel-park").innerHTML =
      '<div class="vs-gauge" style="margin-bottom:10px">' +
        '<div><span>계획 주차</span><strong>' + M.planTotal + '대</strong><em>지상 ' + M.groundStalls + ' · 지하 ' + M.underCap + '</em></div>' +
        '<div><span>법정 필요(간이)</span><strong class="' + (M.short > 0 ? "up" : "") + '">' + M.need + '대</strong><em>' + (M.short > 0 ? M.short + '대 부족' : "충족") + '</em></div>' +
      '</div>' +
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>주차 방식</span></div>' +
        '<div class="seg-wrap"><select id="in-parkmode" style="width:100%;height:32px;border:1px solid var(--line);border-radius:7px;font-size:12px;font-weight:600;padding:0 8px">' +
          '<option value="auto"' + (p.parkMode === "auto" ? " selected" : "") + '>자동 (지상 자주식 + 지하 자주식)</option>' +
          '<option value="ground"' + (p.parkMode === "ground" ? " selected" : "") + '>지상 자주식</option>' +
          '<option value="under"' + (p.parkMode === "under" ? " selected" : "") + '>지하 자주식</option>' +
          '<option value="machine"' + (p.parkMode === "machine" ? " selected" : "") + '>지하 기계식(2단)</option>' +
        '</select></div>' +
        '<div class="vs-ctl-hint">기계식은 24㎡/대, 자주식은 40㎡/대(차로 포함)로 지하 수용대수를 계산합니다.</div></div>' +
      '<div class="vs-sec-title">산정 기준</div>' +
      '<div class="vs-ctl-hint" style="font-size:11px">시설면적 ÷ 용도별 기준면적(㎡/대)의 합계를 올림합니다. 서울시 조례 별표2 축약값이며, 근생·판매·업무는 지구단위계획에서 완화·강화될 수 있습니다.</div>' +
      '<div class="vs-sec-title">배치 요약</div>' +
      '<div class="vs-def"><dt>지상 구획</dt><dd>' + M.groundStalls + '면</dd></div>' +
      '<div class="vs-def"><dt>장애인 구획</dt><dd>' + M.park.stalls.filter(function (s) { return s.dis; }).length + '면 (3.3×5.0m)</dd></div>' +
      '<div class="vs-def"><dt>일반 구획</dt><dd>2.5×5.0m</dd></div>' +
      '<div class="vs-def"><dt>지하 수용</dt><dd>' + M.underCap + '대 (' + (p.parkMode === "machine" ? "기계식" : "자주식") + ')</dd></div>' +
      '<p class="vs-note">지상 배치는 대지 경계 여유공간에 구획을 나열한 개략도입니다. 회차·차로 폭·경사·소방 진입은 실제 설계에서 확인해야 합니다.</p>';

    /* 층고·코어 */
    $("#vs-panel-core").innerHTML =
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>1층 층고</span><b id="lbl-f1h">' + n1(p.f1Height) + 'm</b></div>' +
        '<input type="range" class="vs-range" id="in-f1h" min="3" max="7" step="0.1" value="' + p.f1Height + '"></div>' +
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>일반층 층고</span><b id="lbl-fh">' + n1(p.floorHeight) + 'm</b></div>' +
        '<input type="range" class="vs-range" id="in-fh" min="2.8" max="5" step="0.1" value="' + p.floorHeight + '">' +
        '<div class="vs-ctl-hint">지상 높이 ' + n1(M.hTop) + 'm (1F ' + n1(p.f1Height) + ' + ' + (p.floors > 1 ? (p.floors - 1) + "×" + n1(p.floorHeight) : "0") + ')</div></div>' +
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>지하층고 B1 / B2</span><b>' + n1(p.b1Height) + ' / ' + n1(p.b2Height) + 'm</b></div>' +
        '<div class="vs-row">' +
          '<input type="range" class="vs-range" id="in-b1h" min="2.8" max="5" step="0.1" value="' + p.b1Height + '">' +
          '<input type="range" class="vs-range" id="in-b2h" min="2.8" max="5" step="0.1" value="' + p.b2Height + '">' +
        '</div>' +
        '<div class="vs-ctl-hint">지하 깊이 ' + n1(M.hBot) + 'm</div></div>' +
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>코어 구성</span><b>층당 ' + n0(M.core) + '㎡</b></div>' +
        '<select id="in-coretype" style="width:100%;height:32px;border:1px solid var(--line);border-radius:7px;font-size:12px;font-weight:600;padding:0 8px">' +
          Object.keys(CORE_TYPES).map(function (k) {
            return '<option value="' + k + '"' + (p.coreType === k ? " selected" : "") + '>' + esc(CORE_TYPES[k].label) + '</option>';
          }).join("") +
        '</select>' +
        '<div class="vs-ctl-hint">' + esc(profileOf().short) + ' 코어율 ' + n1(profileOf().core * 100) + '% · ' + esc((CORE_TYPES[p.coreType] || CORE_TYPES.normal).name) + ' 가정 · 자동 산정 ' + n0(M.foot * profileOf().core) + '㎡</div>' +
        '<div class="vs-row" style="margin-top:6px"><div class="vs-field"><label>코어 면적 직접입력 <span class="unit">㎡/층</span></label><input type="number" id="in-corearea" min="0" step="1" value="' + (p.coreOverride || "") + '" placeholder="자동"></div></div>' +
      '</div>' +
      '<div class="vs-ctl"><div class="vs-ctl-head"><span>코어 위치</span></div>' +
        '<div class="vs-seg" data-seg="corePos">' +
          [["NW", "북서"], ["N", "북"], ["NE", "북동"], ["W", "서"], ["E", "동"], ["SW", "남서"], ["S", "남"], ["SE", "남동"]].map(function (x) {
            return '<button type="button" data-v="' + x[0] + '" class="' + (p.corePos === x[0] ? "on" : "") + '">' + x[1] + '</button>';
          }).join("") +
        '</div>' +
        '<div class="vs-ctl-hint">2D·3D 매스에서 코어 위치를 바꿔 일조·접도 조건을 비교합니다.</div></div>';
    bindControls();
  }

  function bindControls() {
    var p = S.params;
    function live(id, key, label, fmt, after) {
      var el = $("#" + id);
      if (!el) return;
      el.addEventListener("input", function () {
        p[key] = parseFloat(el.value);
        if (label) { var lb = $("#" + label); if (lb) lb.textContent = fmt ? fmt(p[key]) : p[key]; }
        if (after) after();
        refreshLive();
      });
    }
    live("in-floors", "floors", "lbl-floors", function (v) { return v + "층"; }, fixUses);
    live("in-basement", "basement", "lbl-basement", function (v) { return v + "층"; });
    live("in-far", "farLimit", "lbl-far", n2);
    live("in-bcr", "bcrLimit", "lbl-bcr", n2);
    live("in-upper", "upperRatio", "lbl-upper", function (v) { return v + "%"; });
    live("in-bratio", "basementRatio", "lbl-bratio", function (v) { return v + "%"; });
    live("in-f1h", "f1Height", "lbl-f1h", function (v) { return n1(v) + "m"; });
    live("in-fh", "floorHeight", "lbl-fh", function (v) { return n1(v) + "m"; });
    live("in-b1h", "b1Height");
    live("in-b2h", "b2Height");
    live("in-corearea", "coreOverride");

    var farN = $("#in-far-n"), bcrN = $("#in-bcr-n");
    if (farN) farN.addEventListener("input", function () {
      p.farLimit = parseFloat(farN.value) || p.farLimit;
      var r = $("#in-far"); if (r) r.value = p.farLimit;
      var l = $("#lbl-far"); if (l) l.textContent = n2(p.farLimit);
      var ap = $("#lbl-applied"); if (ap) ap.textContent = n2(p.farLimit) + "% / " + n2(p.bcrLimit) + "%";
      refreshLive();
    });
    if (bcrN) bcrN.addEventListener("input", function () {
      p.bcrLimit = parseFloat(bcrN.value) || p.bcrLimit;
      var r = $("#in-bcr"); if (r) r.value = p.bcrLimit;
      var l = $("#lbl-bcr"); if (l) l.textContent = n2(p.bcrLimit);
      var ap = $("#lbl-applied"); if (ap) ap.textContent = n2(p.farLimit) + "% / " + n2(p.bcrLimit) + "%";
      refreshLive();
    });

    $$("#vs-panel-scale [data-seg=lowZone] button").forEach(function (b) {
      b.addEventListener("click", function () {
        p.lowZone = parseInt(b.getAttribute("data-v"), 10);
        $$("#vs-panel-scale [data-seg=lowZone] button").forEach(function (x) { x.classList.toggle("on", x === b); });
        refreshLive();
      });
    });
    $$("#vs-panel-scale [data-preset]").forEach(function (b) {
      b.addEventListener("click", function () {
        var k = b.getAttribute("data-preset");
        if (k === "max") { p.farLimit = p.farBase; p.bcrLimit = p.bcrBase; }
        if (k === "minbase") { p.basement = 1; }
        if (k === "park") { p.basement = Math.max(2, p.basement); p.parkMode = "under"; }
        renderControls(); refreshLive();
      });
    });
    $$("#vs-panel-use .vs-use-sel").forEach(function (sel) {
      sel.addEventListener("change", function () {
        var f = parseInt(sel.getAttribute("data-use"), 10);
        p.uses[f - 1] = sel.value;
        refreshLive();
      });
    });
    $$("#vs-panel-use [data-seg=usePreset] button").forEach(function (b) {
      b.addEventListener("click", function () {
        var k = b.getAttribute("data-v");
        applyProfile(k === "office" ? "office" : "mixed");
        renderControls(); refreshLive(); renderUsebar();
      });
    });
    var mu = $("#in-mainuse");
    if (mu) mu.addEventListener("change", function () {
      applyProfile(mu.value);
      S.floor = 1;
      renderControls();
      refreshLive();
      renderUsebar();
      setStatus(profileOf().label + " 기준으로 층고·코어율·매스·주차·단가를 바꿨습니다. 지상 " + p.floors + "층 · 용적률 상한 " + n2(p.farLimit) + "%", "ok");
    });
    $$("#vs-panel-law [data-seg=basis] button").forEach(function (b) {
      b.addEventListener("click", function () {
        applyBasis(b.getAttribute("data-v"));
        renderControls();
        refreshLive();
        setStatus(basisLabel() + " 기준을 적용했습니다. 상한 " + n2(p.farLimit) + "% / " + n2(p.bcrLimit) + "%", "ok");
      });
    });
    var planMap = { "in-plan-base": "base", "in-plan-allow": "allow", "in-plan-cap": "cap", "in-plan-bcr": "bcr" };
    Object.keys(planMap).forEach(function (id) {
      var el = $("#" + id);
      if (!el) return;
      el.addEventListener("input", function () {
        var v = parseFloat(el.value) || 0;
        S.plan[planMap[id]] = v;
        if (planMap[id] !== "bcr") {
          if (S.plan.cap > 0) p.farLimit = S.plan.cap;
          else if (S.plan.allow > 0) p.farLimit = S.plan.allow;
          else if (S.plan.base > 0) p.farLimit = S.plan.base;
          if (S.plan.base > 0) p.farBase = S.plan.base;
          var r = $("#in-far"); if (r) r.value = p.farLimit;
          var l = $("#lbl-far"); if (l) l.textContent = n2(p.farLimit);
          var n = $("#in-far-n"); if (n) n.value = p.farLimit;
        } else if (v > 0) {
          p.bcrLimit = v; p.bcrBase = v;
          var rb = $("#in-bcr"); if (rb) rb.value = p.bcrLimit;
          var lb = $("#lbl-bcr"); if (lb) lb.textContent = n2(p.bcrLimit);
          var nb = $("#in-bcr-n"); if (nb) nb.value = p.bcrLimit;
        }
        fitFloors(p);
        p.uses = floorUsesFor(p.mainUse || "mixed", p.floors);
        var ap = $("#lbl-applied"); if (ap) ap.textContent = n2(p.farLimit) + "% / " + n2(p.bcrLimit) + "%";
        var lh = $("#lbl-law-hint"); if (lh) lh.textContent = lawHintText();
        setStatus("지구단위계획 기준 " + n2(p.farLimit) + "% / " + n2(p.bcrLimit) + "%를 적용했습니다.", "ok");
        refreshLive();
      });
      el.addEventListener("change", function () { renderControls(); });
    });
    var pm = $("#in-parkmode");
    if (pm) pm.addEventListener("change", function () { p.parkMode = pm.value; refreshLive(); });
    var ct = $("#in-coretype");
    if (ct) ct.addEventListener("change", function () { p.coreType = ct.value; refreshLive(); });
    $$("#vs-panel-core [data-seg=corePos] button").forEach(function (b) {
      b.addEventListener("click", function () {
        p.corePos = b.getAttribute("data-v");
        $$("#vs-panel-core [data-seg=corePos] button").forEach(function (x) { x.classList.toggle("on", x === b); });
        refreshLive();
      });
    });
  }

  function fixUses() {
    var p = S.params;
    var base = floorUsesFor(p.mainUse || "mixed", p.floors);
    var next = [];
    for (var i = 0; i < p.floors; i++) next.push(p.uses[i] || base[i]);
    p.uses = next;
  }

  var liveTimer = null;
  function refreshLive() {
    clearTimeout(liveTimer);
    liveTimer = setTimeout(function () {
      S.floor = Math.min(S.floor, S.params.floors) || 1;
      var fs = $("#vs-floor");
      if (fs) { fs.max = S.params.floors; fs.value = S.floor; }
      S.M = compute();
      renderKpis();
      renderViewer();
      renderAreaTable();
      renderBiz();
      renderParamsSummary();
      renderPrintSummary();
      renderBuilding();
      renderUsebar();
      renderNotices();
      syncBizInputs();
      var b = $("#vs-panel-reason");
      if (b) renderReason();
    }, 60);
  }

  /* ---------------- 뷰어 ---------------- */
  function showEl(el, on) {
    if (!el) return;
    if (on) el.removeAttribute("hidden"); else el.setAttribute("hidden", "");
  }

  function setView(v) {
    S.view = v;
    $$("#vs-views button").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-view") === v); });
    showEl($("#vs-map"), v === "map");
    showEl($("#vs-svg"), v === "plan" || v === "parking");
    showEl($("#vs-3d"), v === "3d");
    showEl($("#vs-3d-hint"), v === "3d");
    $("#vs-floor-wrap").style.display = (v === "plan" || v === "parking" || v === "3d") ? "" : "none";
    if (v === "map") {
      renderMap();
      setTimeout(function () {
        if (MAP.map && window.naver && naver.maps) {
          try { naver.maps.Event.trigger(MAP.map, "resize"); } catch (e) {}
          if (S.lat && S.lng) MAP.map.morph(new naver.maps.LatLng(S.lat, S.lng), 17);
        }
      }, 120);
    }
    if (v === "3d") {
      render3D();
      setTimeout(function () {
        if (R3.renderer) {
          var host = $("#vs-3d");
          R3.renderer.setSize(host.clientWidth, host.clientHeight, false);
          R3.camera.aspect = host.clientWidth / host.clientHeight;
          R3.camera.updateProjectionMatrix();
          updateCamera();
          R3.renderer.render(R3.scene, R3.camera);
        }
      }, 80);
    }
    if (v === "plan" || v === "parking") renderSvg();
  }

  function renderViewer() {
    if (!S.ready) return;
    if (S.view === "map") { renderMap(); return; }
    if (S.view === "3d") { render3D(); return; }
    renderSvg();
  }

  function renderSvg() {
    var M = S.M;
    var svg = $("#vs-svg");
    if (!M || !S.localPoly.length) return;
    var parking = S.view === "parking";
    var W = 800, H = 520, pad = 46;
    var poly = S.localPoly;
    var b = bbox(poly);
    var w = Math.max(1, b[2] - b[0]), h = Math.max(1, b[3] - b[1]);
    var scale = Math.min((W - pad * 2) / w, (H - pad * 2) / h) * S.zoom;
    var cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    function tx(pt) {
      return [(pt[0] - cx) * scale + W / 2 + S.panX, -(pt[1] - cy) * scale + H / 2 + S.panY];
    }
    function pathOf(pl) {
      return pl.map(function (p, i) {
        var q = tx(p);
        return (i === 0 ? "M" : "L") + q[0].toFixed(1) + " " + q[1].toFixed(1);
      }).join(" ") + " Z";
    }
    var out = [];
    out.push('<rect width="' + W + '" height="' + H + '" fill="#0e211b"/>');
    // 그리드
    var step = scale > 4 ? 5 : scale > 1.6 ? 10 : scale > 0.7 ? 20 : 50;
    out.push('<g stroke="#1b3a30" stroke-width="0.7">');
    for (var gx = Math.floor((cx - W / 2 / scale) / step) * step; gx < cx + W / 2 / scale; gx += step) {
      var x1 = tx([gx, 0])[0];
      out.push('<line x1="' + x1.toFixed(1) + '" y1="0" x2="' + x1.toFixed(1) + '" y2="' + H + '"/>');
    }
    for (var gy = Math.floor((cy - H / 2 / scale) / step) * step; gy < cy + H / 2 / scale; gy += step) {
      var y1 = tx([0, gy])[1];
      out.push('<line x1="0" y1="' + y1.toFixed(1) + '" x2="' + W + '" y2="' + y1.toFixed(1) + '"/>');
    }
    out.push('</g>');

    // 대지
    out.push('<path d="' + pathOf(poly) + '" fill="rgba(126,201,162,0.10)" stroke="#7ec9a2" stroke-width="2.2"/>');

    // 건축 바닥 (선택 층) — 용도별 색조
    var fIdx = clamp(S.floor, 1, S.params.floors) - 1;
    var fArea = M.floorAreas[fIdx] || M.foot;
    var footPoly = (M.floorPolys && M.floorPolys[fIdx]) || M.footPoly || scalePoly(poly, 0.7);
    out.push('<path d="' + pathOf(footPoly) + '" fill="rgba(' + profileOf().rgb + ',0.60)" stroke="#eaf3ee" stroke-width="1.6"/>');

    // 코어
    var coreRect = coreRectOf(footPoly, M.core);
    if (coreRect) {
      var cp = coreRect.map(tx);
      out.push('<path d="' + cp.map(function (q, i) { return (i ? "L" : "M") + q[0].toFixed(1) + " " + q[1].toFixed(1); }).join(" ") + ' Z" fill="#2f7fd0" stroke="#9fd0ff" stroke-width="1.1"/>');
      var cc = tx(centroid(coreRect));
      out.push('<text x="' + cc[0].toFixed(1) + '" y="' + cc[1].toFixed(1) + '" fill="#eaf4ff" font-size="10" font-weight="700" text-anchor="middle">코어 ' + n0(M.core) + '㎡</text>');
    }

    if (parking) {
      // 주차 구획
      M.park.stalls.forEach(function (st) {
        var local = rectCorners(st);
        var pts = local.map(tx);
        out.push('<path d="' + pts.map(function (q, i) { return (i ? "L" : "M") + q[0].toFixed(1) + " " + q[1].toFixed(1); }).join(" ") +
          ' Z" fill="' + (st.dis ? "#c07c3c" : "#d9a441") + '" stroke="#f6dfae" stroke-width="0.8"/>');
        if (scale > 1.1) {
          var c0 = tx([st.x, st.y]);
          out.push('<text x="' + c0[0].toFixed(1) + '" y="' + (c0[1] + 3).toFixed(1) + '" fill="#2b1b06" font-size="7.5" font-weight="700" text-anchor="middle">' + (st.dis ? "♿" : st.n) + '</text>');
        }
      });
      // 차로
      M.park.rows.forEach(function (r) {
        var a = tx(r.aisleA), bb = tx(r.aisleB);
        out.push('<line x1="' + a[0].toFixed(1) + '" y1="' + a[1].toFixed(1) + '" x2="' + bb[0].toFixed(1) + '" y2="' + bb[1].toFixed(1) + '" stroke="#8fb9a4" stroke-width="5" stroke-opacity="0.25" stroke-linecap="round"/>');
      });
      var badge = "주차 배치 · 지상 " + M.groundStalls + "면 / 필요 " + M.need + "대";
      $("#vs-stage-badge").textContent = badge;
    } else {
      $("#vs-stage-badge").textContent = (fIdx + 1) + "F · " + esc(S.params.uses[fIdx] || "") + " · 높이 " + n1((fIdx === 0 ? S.params.f1Height : S.params.f1Height + fIdx * S.params.floorHeight)) +
        "m · " + n0(fArea) + "㎡";
    }

    // 경계 치수
    for (var i = 0; i < poly.length; i++) {
      var a2 = poly[i], b2 = poly[(i + 1) % poly.length];
      var len = Math.hypot(b2[0] - a2[0], b2[1] - a2[1]);
      if (len < 6) continue;
      var mid = [(a2[0] + b2[0]) / 2, (a2[1] + b2[1]) / 2];
      var mp = tx(mid);
      out.push('<text x="' + mp[0].toFixed(1) + '" y="' + (mp[1] - 4).toFixed(1) + '" fill="#8fd6b1" font-size="9.5" font-weight="700" text-anchor="middle">' + n1(len) + 'm</text>');
    }

    // 스케일바
    var barM = step * 2;
    var barPx = barM * scale;
    out.push('<g transform="translate(' + (W - 24 - barPx) + ',' + (H - 24) + ')">' +
      '<line x1="0" y1="0" x2="' + barPx + '" y2="0" stroke="#cfe6da" stroke-width="2"/>' +
      '<line x1="0" y1="-3" x2="0" y2="3" stroke="#cfe6da" stroke-width="2"/>' +
      '<line x1="' + barPx + '" y1="-3" x2="' + barPx + '" y2="3" stroke="#cfe6da" stroke-width="2"/>' +
      '<text x="' + (barPx / 2) + '" y="-6" fill="#cfe6da" font-size="9" text-anchor="middle">' + barM + 'm</text></g>');

    if (!parking) {
      // 배지와 중복되지 않도록 도면 안 라벨은 생략
    }
    svg.innerHTML = out.join("");
  }

  function rectCorners(st) {
    var halfW = st.w / 2, halfD = st.d / 2;
    var ang = st.ang * Math.PI / 180;
    var cos = Math.cos(ang), sin = Math.sin(ang);
    return [[-halfW, -halfD], [halfW, -halfD], [halfW, halfD], [-halfW, halfD]].map(function (p) {
      return [st.x + p[0] * cos - p[1] * sin, st.y + p[0] * sin + p[1] * cos];
    });
  }

  function coreRectOf(footPoly, coreArea) {
    if (!footPoly.length) return null;
    var b = bbox(footPoly);
    var side = Math.sqrt(Math.max(9, coreArea));
    var wCore = Math.min(side * 1.15, (b[2] - b[0]) * 0.42);
    var dCore = Math.min(coreArea / wCore, (b[3] - b[1]) * 0.42);
    var inset = 1.2;
    var x0, y0;
    var pos = S.params.corePos;
    if (pos.indexOf("W") >= 0) x0 = b[0] + inset;
    else if (pos.indexOf("E") >= 0) x0 = b[2] - inset - wCore;
    else x0 = (b[0] + b[2]) / 2 - wCore / 2;
    if (pos.indexOf("S") >= 0) y0 = b[1] + inset;
    else if (pos.indexOf("N") >= 0) y0 = b[3] - inset - dCore;
    else y0 = (b[1] + b[3]) / 2 - dCore / 2;
    return [[x0, y0], [x0 + wCore, y0], [x0 + wCore, y0 + dCore], [x0, y0 + dCore]];
  }

  /* ---- 지적도 ---- */
  var MAP = { map: null, cad: null, poly: null, marker: null, inited: false };
  function renderMap() {
    if (!S.ring.length) return;
    DC.loadNaverMaps(function () {
      if (!window.naver || !naver.maps) return;
      var center = new naver.maps.LatLng(S.lat || S.ring[0][1], S.lng || S.ring[0][0]);
      if (!MAP.map) {
        MAP.map = new naver.maps.Map("vs-map", {
          center: center, zoom: 17,
          mapTypeControl: false, scaleControl: true, logoControl: true
        });
        try { MAP.cad = new naver.maps.CadastralLayer(); MAP.cad.setMap(MAP.map); } catch (e) {}
      } else {
        MAP.map.setCenter(center);
        MAP.map.setZoom(17);
      }
      if (MAP.poly) { MAP.poly.setMap(null); MAP.poly = null; }
      if (MAP.marker) { MAP.marker.setMap(null); MAP.marker = null; }
      var path = S.ring.map(function (p) { return new naver.maps.LatLng(p[1], p[0]); });
      if (path.length) {
        MAP.poly = new naver.maps.Polygon({
          map: MAP.map, paths: [path],
          fillColor: "#006839", fillOpacity: 0.22,
          strokeColor: "#112b23", strokeOpacity: 0.95, strokeWeight: 2
        });
      }
    });
  }

  /* ---- 3D ---- */
  var T3 = { ready: false, loading: false, queue: false };
  function loadThree(cb) {
    if (window.THREE) { cb(); return; }
    if (T3.loading) { T3.queue = cb; return; }
    T3.loading = true;
    var sc = document.createElement("script");
    sc.src = "https://cdn.jsdelivr.net/npm/three@0.152.2/build/three.min.js";
    sc.onload = function () { T3.loading = false; cb(); if (T3.queue) T3.queue(); };
    sc.onerror = function () {
      T3.loading = false;
      $("#vs-3d").innerHTML = '<div style="padding:24px;color:#cfe6da;font-size:12px">3D 라이브러리를 불러오지 못했습니다. 2D 배치로 확인해 주세요.</div>';
    };
    document.head.appendChild(sc);
  }

  var R3 = { renderer: null, scene: null, camera: null, group: null, theta: -0.6, phi: 1.05, radius: 190, target: [0, 6, 0] };

  function render3D() {
    if (!S.localPoly.length) return;
    loadThree(function () {
      var host = $("#vs-3d");
      var THREE = window.THREE;
      if (!THREE) return;
      var w = host.clientWidth || 600, h = host.clientHeight || 420;
      if (!R3.renderer) {
        R3.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
        R3.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        host.appendChild(R3.renderer.domElement);
        R3.scene = new THREE.Scene();
        R3.scene.background = new THREE.Color(0x0e211b);
        R3.scene.fog = new THREE.Fog(0x0e211b, 260, 620);
        R3.camera = new THREE.PerspectiveCamera(45, w / h, 1, 2000);
        R3.scene.add(new THREE.HemisphereLight(0xdff0e7, 0x14261f, 0.95));
        var dir = new THREE.DirectionalLight(0xffffff, 1.05);
        dir.position.set(120, 180, 90);
        R3.scene.add(dir);
        var grid = new THREE.GridHelper(240, 24, 0x3a6d59, 0x23493b);
        grid.position.y = -0.02;
        grid.material.transparent = true;
        grid.material.opacity = 0.4;
        R3.scene.add(grid);
        R3.group = new THREE.Group();
        R3.scene.add(R3.group);
        bindOrbit(R3.renderer.domElement);
      }
      R3.renderer.setSize(w, h, false);
      R3.camera.aspect = w / h;
      R3.camera.updateProjectionMatrix();
      buildScene(THREE);
      updateCamera();
      R3.renderer.render(R3.scene, R3.camera);
      var badge3 = $("#vs-stage-badge");
      if (badge3) badge3.textContent = profileOf().label + " · 지상 " + S.params.floors + "F · 높이 " + n1(S.M.hTop) + "m";
    });
  }

  function buildScene(THREE) {
    while (R3.group.children.length) {
      var c = R3.group.children.pop();
      if (c.geometry) c.geometry.dispose();
      if (c.material) { if (Array.isArray(c.material)) c.material.forEach(function (m) { m.dispose(); }); else c.material.dispose(); }
    }
    var M = S.M, p = S.params;
    var prof3 = profileOf();
    var poly = S.localPoly;
    var c = centroid(poly);
    function v(pt) { return new THREE.Vector3(pt[0] - c[0], 0, -(pt[1] - c[1])); }
    function shapeOf(pl) {
      var s = new THREE.Shape();
      pl.forEach(function (pt, i) {
        var q = [pt[0] - c[0], pt[1] - c[1]];
        if (i === 0) s.moveTo(q[0], q[1]); else s.lineTo(q[0], q[1]);
      });
      s.closePath();
      return s;
    }
    // 대지
    var siteShape = shapeOf(poly);
    var siteGeo = new THREE.ShapeGeometry(siteShape);
    siteGeo.rotateX(Math.PI / 2);
    var siteMesh = new THREE.Mesh(siteGeo, new THREE.MeshBasicMaterial({ color: 0x24503f, side: THREE.DoubleSide }));
    siteMesh.position.y = 0.06;
    R3.group.add(siteMesh);
    // 대지 경계선 (닫힌 루프)
    var pts = poly.map(function (pt) { return new THREE.Vector3(pt[0] - c[0], 0.55, -(pt[1] - c[1])); });
    pts.push(pts[0]);
    R3.group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0x7ec9a2, linewidth: 2 })));

    // 층별 매스
    var y = 0;
    for (var i = 1; i <= p.floors; i++) {
      var fh = i === 1 ? p.f1Height : p.floorHeight;
      var fArea = M.floorAreas[i - 1] || M.foot;
      var fp = (M.floorPolys && M.floorPolys[i - 1]) || scalePoly(poly, Math.sqrt(fArea / Math.max(1, M.A)) * 0.985);
      var geo = new THREE.ExtrudeGeometry(shapeOf(fp), { depth: fh - 0.18, bevelEnabled: false });
      geo.rotateX(Math.PI / 2);
      var isSel = i === S.floor;
      var mat = new THREE.MeshStandardMaterial({
        color: isSel ? prof3.c3dSel : prof3.c3d,
        transparent: true, opacity: isSel ? 0.95 : 0.55,
        roughness: 0.6, metalness: 0.05,
        side: THREE.DoubleSide
      });
      var mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = y + fh;
      R3.group.add(mesh);
      // 층 테두리
      var ring = fp.map(function (pt) { return new THREE.Vector3(pt[0] - c[0], y + fh, -(pt[1] - c[1])); });
      ring.push(ring[0]);
      R3.group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring),
        new THREE.LineBasicMaterial({ color: isSel ? 0xffffff : 0x7ec9a2, transparent: true, opacity: isSel ? 0.95 : 0.55 })));
      y += fh;
    }

    // 코어
    var corePoly = coreRectOf((M.floorPolys && M.floorPolys[0]) || M.footPoly || poly, M.core);
    if (corePoly) {
      var cb = bbox(corePoly);
      var cw = cb[2] - cb[0], cd = cb[3] - cb[1];
      var coreGeo = new THREE.BoxGeometry(cw, y + 1.2, cd);
      var coreMesh = new THREE.Mesh(coreGeo, new THREE.MeshStandardMaterial({ color: 0x2f7fd0, roughness: 0.5, metalness: 0.15 }));
      var cc = centroid(corePoly);
      coreMesh.position.set(cc[0] - c[0], y / 2 + 0.6, -(cc[1] - c[1]));
      R3.group.add(coreMesh);
    }

    // 지하 매스(반투명)
    for (var b2 = 1; b2 <= p.basement; b2++) {
      var bh = b2 === 1 ? p.b1Height : p.b2Height;
      var bp = scalePoly(poly, Math.sqrt((M.bAreas[b2 - 1] || 0) / Math.max(1, M.A)) * 0.985);
      var bg = new THREE.ExtrudeGeometry(shapeOf(bp), { depth: bh - 0.15, bevelEnabled: false });
      bg.rotateX(Math.PI / 2);
      var bm = new THREE.Mesh(bg, new THREE.MeshStandardMaterial({ color: 0x244a5a, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
      bm.position.y = -((b2 - 1) * 3.6);
      R3.group.add(bm);
    }

    // 주변 도로 표시 (대지 외곽 여유)
    var outer = scalePoly(poly, 1.14);
    var roadPts = outer.map(function (pt) { return new THREE.Vector3(pt[0] - c[0], 0.12, -(pt[1] - c[1])); });
    roadPts.push(roadPts[0]);
    R3.group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(roadPts),
      new THREE.LineBasicMaterial({ color: 0x4f7a68, transparent: true, opacity: 0.6 })));

    var bb = bbox(poly);
    var span = Math.max(bb[2] - bb[0], bb[3] - bb[1]);
    R3.target = [0, Math.min(y * 0.45, 16), 0];
    R3.radius = clamp(Math.max(span * 2.2, y * 2.4, 40), 40, 600);
    R3.phi = 0.98;
  }

  function updateCamera() {
    if (!R3.camera) return;
    var r = R3.radius;
    var x = r * Math.sin(R3.phi) * Math.sin(R3.theta);
    var y = r * Math.cos(R3.phi);
    var z = r * Math.sin(R3.phi) * Math.cos(R3.theta);
    R3.camera.position.set(R3.target[0] + x, R3.target[1] + y, R3.target[2] + z);
    R3.camera.lookAt(R3.target[0], R3.target[1], R3.target[2]);
  }

  function bindOrbit(el) {
    var dragging = false, lx = 0, ly = 0, pinch = 0;
    el.style.cursor = "grab";
    el.addEventListener("pointerdown", function (e) {
      dragging = true; lx = e.clientX; ly = e.clientY; el.style.cursor = "grabbing";
      if (el.setPointerCapture) { try { el.setPointerCapture(e.pointerId); } catch (err) {} }
    });
    el.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      var dx = e.clientX - lx, dy = e.clientY - ly;
      lx = e.clientX; ly = e.clientY;
      if (e.shiftKey) {
        R3.target[0] -= dx * 0.6; R3.target[1] += dy * 0.6;
      } else {
        R3.theta -= dx * 0.008;
        R3.phi = clamp(R3.phi - dy * 0.006, 0.18, 1.48);
      }
      updateCamera();
      R3.renderer.render(R3.scene, R3.camera);
    });
    function end() { dragging = false; el.style.cursor = "grab"; }
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("wheel", function (e) {
      e.preventDefault();
      R3.radius = clamp(R3.radius * (1 + Math.sign(e.deltaY) * 0.09), 25, 1200);
      updateCamera();
      R3.renderer.render(R3.scene, R3.camera);
    }, { passive: false });
    el.addEventListener("touchmove", function (e) {
      if (e.touches.length === 2) {
        e.preventDefault();
        var d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        if (pinch) {
          R3.radius = clamp(R3.radius * (pinch / d), 25, 1200);
          updateCamera();
          R3.renderer.render(R3.scene, R3.camera);
        }
        pinch = d;
      }
    }, { passive: false });
    el.addEventListener("touchend", function () { pinch = 0; });
  }

  /* ---------------- 면적표 ---------------- */
  function renderAreaTable() {
    var M = S.M, box = $("#vs-area-table");
    if (!M || !S.ready) return;
    var p = S.params;
    var rows = [];
    for (var f = p.floors; f >= 1; f--) {
      var area = M.floorAreas[f - 1];
      var hAt = p.f1Height + (f - 1) * p.floorHeight;
      rows.push('<tr><td>' + f + 'F</td><td class="lbl" style="text-align:left">' + esc(S.params.uses[f - 1] || "-") + '</td>' +
        '<td>' + n1(hAt) + 'm</td><td>' + n0(Math.max(0, area - M.core)) + '</td><td>' + n0(M.core) + '</td>' +
        '<td>0</td><td>' + n0(area) + '</td></tr>');
    }
    for (var b = 1; b <= p.basement; b++) {
      var barea = M.bAreas[b - 1];
      var bcore = Math.round(M.core * 0.6);
      var park = Math.max(0, barea - bcore - (b === 1 ? barea * 0.06 : 0));
      rows.push('<tr><td>B' + b + '</td><td class="lbl" style="text-align:left">' + (b === 1 ? (profileOf().dwellLabel === "공동주택" ? "부대시설 + 주차" : "근생·업무 + 주차") : "주차장") + '</td>' +
        '<td>-' + n1(b === 1 ? p.b1Height : p.b2Height) + 'm</td><td>' + n0(Math.max(0, barea - bcore - park)) + '</td>' +
        '<td>' + n0(bcore) + '</td><td>' + n0(park) + '</td><td>' + n0(barea) + '</td></tr>');
    }
    box.innerHTML =
      '<table class="vs-table"><thead><tr><th>층</th><th>계획 용도</th><th>높이</th><th>전용(추정)</th><th>층공용</th><th>주차·설비</th><th>층전체</th></tr></thead>' +
      '<tbody>' + rows.join("") +
      '<tr class="sum"><td>지상 소계</td><td></td><td></td><td>' + n0(M.netGround) + '</td><td>' + n0(M.coreTotal) + '</td><td>0</td><td>' + n0(M.farArea) + '</td></tr>' +
      '<tr class="sum"><td>지하 소계</td><td></td><td></td><td>-</td><td>-</td><td>' + n0(M.bTotal) + '</td><td>' + n0(M.bTotal) + '</td></tr>' +
      '<tr class="total"><td>전체 합계</td><td></td><td></td><td>' + n0(M.netGround) + '</td><td>' + n0(M.coreTotal) + '</td><td>' + n0(M.bTotal) + '</td><td>' + n0(M.total) + '</td></tr>' +
      '</tbody></table>' +
      '<p class="vs-note">면적은 ㎡ 기준입니다. 전용(추정) + 층공용(코어) = 지상 층전체 · 지하는 주차·설비 면적으로 구분했습니다.</p>';
    $("#vs-area-sum").textContent = "지상 " + n0(pyeong(M.farArea)) + "평 · 지하 " + n0(pyeong(M.bTotal)) + "평 · 합계 " + n0(pyeong(M.total)) + "평";
  }

  /* ---------------- 사업수지 ---------------- */
  function bizCalc() {
    var M = S.M, p = S.params.biz;
    if (!M) return null;
    var groundP = pyeong(M.farArea);
    var underP = pyeong(M.bTotal) * 0.85;   // 지하 굴착 환산(층고 4m 기준 근사)
    var totalP = groundP + underP;
    var buildCost = totalP * (p.unit || 0);   // 만원
    var buy = (p.buy || 0) * 10000;           // 억원→만원
    var taxBuy = p.useTaxBuy ? buy * (p.taxBuy / 100) : 0;
    var broker = p.useBroker ? buy * (p.broker / 100) : 0;
    var newTax = p.useTaxNew ? (buildCost + (p.lift || 0) * 10000) * (p.taxNew / 100) : 0;
    var reserve = buildCost * (p.reserve / 100);
    var lift = (p.lift || 0) * 10000;
    var loan = (p.loan || 0) * 10000;
    var interest = loan * (p.rate / 100) * ((p.months || 0) / 12);
    var total = buy + taxBuy + broker + buildCost + lift + newTax + reserve + interest;
    var self = total - loan;
    var sell = (p.sell || 0) * 10000;
    var sellCost = sell * (p.sellCost / 100);
    var profit = sell > 0 ? sell - sellCost - total : null;
    var roi = (profit != null && total > 0) ? profit / total * 100 : null;
    var roe = (profit != null && self > 0) ? profit / self * 100 : null;
    var bep = total / (1 - (p.sellCost || 0) / 100);
    return {
      groundP: groundP, underP: underP, totalP: totalP, buildCost: buildCost,
      buy: buy, taxBuy: taxBuy, broker: broker, newTax: newTax, reserve: reserve,
      lift: lift, loan: loan, interest: interest, total: total, self: self,
      sell: sell, sellCost: sellCost, profit: profit, roi: roi, roe: roe, bep: bep,
      unit: p.unit || 0, taxBuyRate: p.taxBuy, brokerRate: p.broker, taxNewRate: p.taxNew
    };
  }

  function renderBiz() {
    var B = bizCalc();
    if (!B) return;
    var M = S.M;
    var kp = $("#vs-biz-kpis");
    kp.innerHTML =
      '<div class="vs-biz-kpi"><span>총사업비</span><strong>' + eok(B.total) + '</strong></div>' +
      '<div class="vs-biz-kpi"><span>필요 자기자금</span><strong>' + eok(B.self) + '</strong></div>' +
      '<div class="vs-biz-kpi dark ' + (B.profit != null && B.profit < 0 ? "neg" : "") + '"><span>예상 사업이익</span><strong>' +
        (B.profit == null ? "—" : eok(B.profit)) + '</strong></div>';

    var rows = [
      ["대상지 매입", "토지·건물 매입", B.buy || null, B.buy ? "직접 입력" : "미입력"],
      ["", "매입 취득세 등", B.taxBuy || null, B.buy ? "매입가 × " + B.taxBuyRate + "%" : "-"],
      ["", "매입 중개·법무", B.broker || null, B.buy ? "매입가 × " + B.brokerRate + "%" : "-"],
      ["건축비용", "건축공사비", B.buildCost, n0(B.totalP) + "평 × " + n0(B.unit) + "만원"],
      ["", "주차설비(리프트)", B.lift || null, "-"],
      ["", "신축 원시취득세 등", B.newTax, "(공사비+설비) × " + B.taxNewRate + "%"],
      ["", "공사 예비비", B.reserve, "공사비 × " + S.params.biz.reserve + "%"],
      ["금융", "대출 이자", B.interest || null, B.loan ? eok(B.loan) + " × " + S.params.biz.rate + "% × " + (S.params.biz.months / 12).toFixed(1) + "년" : "무차입"],
      ["총사업비", "총사업비", B.total, "비용 합계"],
      ["매각", "예상 매각대금", B.sell || null, B.sell ? (S.params.biz.sellAuto ? "용도 기준 자동" : "직접 입력") : "미입력"],
      ["", "매각 비용", B.sellCost || null, B.sell ? "매각가 × " + S.params.biz.sellCost + "%" : "-"],
      ["손익", "예상 사업이익", B.profit, "세전"]
    ];
    $("#vs-biz-table").innerHTML =
      '<table class="vs-table" style="min-width:0"><thead><tr><th>구분</th><th>항목</th><th>금액</th><th>산출 근거</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td class="lbl">' + (r[0] || "") + '</td><td class="lbl" style="color:var(--ink)">' + r[1] + '</td><td>' +
          (r[2] == null ? "—" : eok(r[2])) + '</td><td class="lbl">' + esc(r[3]) + '</td></tr>';
      }).join("") +
      '</tbody></table>' +
      '<div class="vs-def" style="margin-top:6px"><dt>손익분기 매각가</dt><dd>' + eok(B.bep) + '</dd></div>' +
      '<div class="vs-def"><dt>총투자 대비 수익률</dt><dd>' + (B.roi == null ? "—" : n1(B.roi) + "%") + '</dd></div>' +
      '<div class="vs-def"><dt>자기자본 수익률</dt><dd>' + (B.roe == null ? "—" : n1(B.roe) + "%") + '</dd></div>';

    $("#vs-biz-note").textContent = "공사비 산정 " + n0(B.totalP) + "평 (지상 " + n0(B.groundP) + "평 " + n0(M.farArea) +
      "㎡ / 지하 굴착 환산 " + n0(B.underP) + "평). 매입가·매각가는 억원 단위 입력이며, 부가세·소득·법인세는 반영하지 않았습니다.";
  }

  function bindBiz() {
    var ids = ["buy", "unit", "sell", "loan", "rate", "months"];
    ids.forEach(function (k) {
      var el = $("#biz-" + k);
      if (!el) return;
      el.addEventListener("input", function () {
        S.params.biz[k] = parseFloat(el.value) || 0;
        if (k === "sell") S.params.biz.sellAuto = false;
        renderBiz();
      });
    });
    var map = { "biz-tax-buy": "taxBuy", "biz-rate-broker": "broker", "biz-tax-new": "taxNew", "biz-reserve": "reserve", "biz-sellcost": "sellCost", "biz-lift": "lift" };
    Object.keys(map).forEach(function (id) {
      var el = $("#" + id);
      if (!el) return;
      el.addEventListener("input", function () {
        S.params.biz[map[id]] = parseFloat(el.value) || 0;
        renderBiz();
      });
    });
    var chk = { "biz-vat": "useTaxBuy", "biz-fee": "useTaxNew", "biz-broker": "useBroker" };
    Object.keys(chk).forEach(function (id) {
      var el = $("#" + id);
      if (!el) return;
      el.addEventListener("change", function () {
        S.params.biz[chk[id]] = el.checked;
        renderBiz();
      });
    });
  }

  /* ---------------- 검토 이력 ---------------- */
  function loadHist() {
    try { return JSON.parse(localStorage.getItem(LS_HIST) || "[]") || []; } catch (e) { return []; }
  }
  function saveHist(list) {
    try { localStorage.setItem(LS_HIST, JSON.stringify(list.slice(0, 30))); } catch (e) {}
  }
  function renderHistory() {
    var box = $("#vs-history");
    if (!box) return;
    var list = loadHist();
    if (!list.length) {
      box.innerHTML = '<div class="vs-empty">저장된 검토안이 없습니다. 상단 [검토안 저장]으로 현재 조건을 남길 수 있습니다.</div>';
      return;
    }
    box.innerHTML = list.map(function (h, i) {
      return '<div class="vs-hist-row"><div style="min-width:0"><b>' + esc(h.addr || "-") + '</b>' +
        '<small>' + esc(h.when) + ' · 지상 ' + h.floors + 'F · ' + n2(h.far) + '% · ' + n0(pyeong(h.la)) + '평</small></div>' +
        '<div class="vs-hist-act"><button type="button" data-hload="' + i + '">불러오기</button>' +
        '<button type="button" data-hdel="' + i + '">삭제</button></div></div>';
    }).join("");
    $$("[data-hload]", box).forEach(function (b) {
      b.addEventListener("click", function () { loadHistAt(parseInt(b.getAttribute("data-hload"), 10)); });
    });
    $$("[data-hdel]", box).forEach(function (b) {
      b.addEventListener("click", function () {
        var list2 = loadHist();
        list2.splice(parseInt(b.getAttribute("data-hdel"), 10), 1);
        saveHist(list2);
        renderHistory();
      });
    });
  }
  function loadHistAt(i) {
    var h = loadHist()[i];
    if (!h) return;
    if (h.params) {
      S.params = JSON.parse(JSON.stringify(h.params));
      if (!S.params.biz) S.params.biz = defaultParams().biz;
      if (S.params.mainUse) S.mainUse = S.params.mainUse;
      if (h.addr && h.addr !== S.addr) {
        loadParcel(h.addr, h.lat, h.lng);
        return;
      }
      renderControls();
      renderAll(true);
      setStatus("저장된 검토안을 불러왔습니다. (" + h.when + ")", "ok");
    }
  }

  /* ---------------- 인쇄 요약 ---------------- */
  function renderPrintSummary() {
    var M = S.M;
    var box = $("#vs-print-summary");
    if (!M || !box) return;
    var B = bizCalc();
    box.innerHTML =
      '<h2 style="font-size:18px;margin-bottom:4px">규모검토 요약</h2>' +
      '<p style="font-size:11px;color:#555;margin-bottom:10px">' + esc(S.addr) + ' · ' + new Date().toLocaleDateString("ko-KR") + '</p>' +
      '<table class="vs-table"><tbody>' +
      [["대지면적", m2p(M.A)], ["용도지역", S.districts.map(function (d) { return d.name + " " + n0(pyeong(d.area)) + "평"; }).join(" / ")],
       ["계획 용도", profileOf().label + " (" + esc(basisLabel()) + " 기준)"],
       ["건축면적", m2p(M.foot)], ["연면적", m2p(M.total)], ["용적률", n2(M.far) + "% (상한 " + n2(M.farLimit) + "%)"],
       ["건폐율", n2(M.bcr) + "% (상한 " + n2(M.bcrLimit) + "%)"], ["규모", "지상 " + S.params.floors + "층 / 지하 " + S.params.basement + "층"],
       ["높이", n1(M.hTop) + "m"], ["주차", "계획 " + M.planTotal + "대 / 필요 " + M.need + "대"],
       ["총사업비", eok(B.total)], ["예상 사업이익", B.profit == null ? "미산정" : eok(B.profit)]]
      .map(function (r) { return '<tr><th style="text-align:left;width:120px">' + r[0] + '</th><td style="text-align:left">' + r[1] + '</td></tr>'; }).join("") +
      '</tbody></table>' +
      '<p style="font-size:10px;color:#666;margin-top:8px">본 검토는 공개 데이터와 입력 조건에 따른 개략 검토이며, 인허가 가능성·설계 적정성을 확정하지 않습니다.</p>';
  }

  /* ---------------- 이벤트 ---------------- */
  function bindStatic() {
    var mub = $("#vs-mainuse");
    if (mub) mub.addEventListener("change", function () {
      if (!S.ready) { mub.value = S.mainUse; return; }
      applyProfile(mub.value);
      S.floor = 1;
      renderControls();
      renderAll(true);
      setStatus(profileOf().label + " 기준으로 층고·코어율·매스·주차·단가를 바꿨습니다. 지상 " + S.params.floors + "층 · 용적률 상한 " + n2(S.params.farLimit) + "%", "ok");
    });
    $("#vs-search-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var v = $("#vs-search-input").value.trim();
      if (!v) return;
      S.floor = 1;
      loadParcel(v, 0, 0);
    });
    $$("#vs-examples [data-addr]").forEach(function (b) {
      b.addEventListener("click", function () {
        $("#vs-search-input").value = b.getAttribute("data-addr");
        S.floor = 1;
        loadParcel(b.getAttribute("data-addr"), 0, 0);
      });
    });
    $$(".vs-tabs").forEach(function (bar) {
      bar.addEventListener("click", function (e) {
        var btn = e.target.closest("button[data-tab]");
        if (!btn) return;
        var name = btn.getAttribute("data-tab");
        $$("button", bar).forEach(function (x) { x.classList.toggle("on", x === btn); });
        var scope = bar.parentNode;
        $$(".vs-panel", scope).forEach(function (p) { p.classList.toggle("on", p.getAttribute("data-panel") === name); });
        if (bar.getAttribute("data-tabs") === "sim" && S.ready) renderControls();
      });
    });
    $$("#vs-views button").forEach(function (b) {
      b.addEventListener("click", function () { setView(b.getAttribute("data-view")); });
    });
    $("#vs-floor").addEventListener("input", function () {
      S.floor = parseInt(this.value, 10) || 1;
      $("#vs-floor-lbl").textContent = S.floor + "F";
      if (S.view === "3d") {
        if (window.THREE && R3.renderer && R3.group) {
          buildScene(window.THREE);
          updateCamera();
          R3.renderer.render(R3.scene, R3.camera);
        }
      } else renderSvg();
    });
    $("#vs-zoom-in").addEventListener("click", function () { S.zoom = clamp(S.zoom * 1.25, 0.3, 6); renderSvg(); });
    $("#vs-zoom-out").addEventListener("click", function () { S.zoom = clamp(S.zoom / 1.25, 0.3, 6); renderSvg(); });
    $("#vs-zoom-fit").addEventListener("click", function () { S.zoom = 1; S.panX = 0; S.panY = 0; renderSvg(); });
    $("#vs-print").addEventListener("click", function () { window.print(); });
    $("#vs-save").addEventListener("click", function () {
      if (!S.ready) { setStatus("먼저 필지를 선택해 주세요.", "err"); return; }
      var list = loadHist();
      var now = new Date();
      list.unshift({
        addr: S.addr, lat: S.lat, lng: S.lng, la: S.la,
        floors: S.params.floors, far: S.M.far, when:
          now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0") +
          " " + String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0"),
        params: JSON.parse(JSON.stringify(S.params))
      });
      saveHist(list);
      renderHistory();
      setStatus("검토안을 저장했습니다. (" + list.length + "건)", "ok");
    });
    $("#vs-reset").addEventListener("click", function () {
      if (!S.ready) return;
      S.params = defaultParams();
      S.floor = 1;
      renderControls();
      renderAll(true);
      setStatus(basisLabel() + " 기준 기본안으로 복원했습니다.", "ok");
    });
    $("#vs-apply").addEventListener("click", function () {
      if (!S.ready) return;
      S.floor = Math.min(S.floor, S.params.floors);
      renderAll(true);
      setStatus("조건을 적용했습니다. 지상 " + S.params.floors + "층 · 용적률 " + n2(S.M.far) + "%", "ok");
    });
    bindBiz();

    // 지도 클릭으로 필지 선택
    window.addEventListener("resize", function () {
      if (S.view === "3d" && R3.renderer) {
        var host = $("#vs-3d");
        R3.renderer.setSize(host.clientWidth, host.clientHeight, false);
        R3.camera.aspect = host.clientWidth / host.clientHeight;
        R3.camera.updateProjectionMatrix();
        R3.renderer.render(R3.scene, R3.camera);
      }
      if (S.view === "plan" || S.view === "parking") renderSvg();
    });
  }

  function init() {
    DC.renderNav("volume");
    S.params = null;
    bindStatic();

    var q = new URLSearchParams(location.search);
    var addr = (q.get("address") || "").trim();
    var lat = parseFloat(q.get("lat")) || 0;
    var lng = parseFloat(q.get("lng")) || 0;
    if (addr) {
      $("#vs-search-input").value = addr;
      loadParcel(addr, lat, lng);
    } else {
      $("#vs-panel-land").innerHTML = '<div class="vs-note">주소를 검색하거나 지도에서 필지를 선택하세요. 예: 서울특별시 서초구 잠원동 28-6</div>';
      $("#vs-panel-building").innerHTML = '<div class="vs-note">필지를 선택하면 건축 개요를 계산합니다.</div>';
      $("#vs-panel-reason").innerHTML = '<div class="vs-note">필지를 선택하면 산정 근거를 보여줍니다.</div>';
      $("#vs-panel-scale").innerHTML = '<div class="vs-note">필지를 선택하면 규모 조건을 조정할 수 있습니다.</div>';
      $("#vs-panel-use").innerHTML = '<div class="vs-note">필지를 선택하면 용도 구성을 지정할 수 있습니다.</div>';
      $("#vs-panel-law").innerHTML = '<div class="vs-note">필지를 선택하면 적용 기준과 지정 내역을 보여줍니다.</div>';
      $("#vs-panel-park").innerHTML = '<div class="vs-note">필지를 선택하면 주차 계획을 보여줍니다.</div>';
      $("#vs-panel-core").innerHTML = '<div class="vs-note">필지를 선택하면 층고·코어를 조정할 수 있습니다.</div>';
      $("#vs-notice").hidden = true;
      renderUsebar();
      setView("map");
      DC.loadNaverMaps(function () {
        if (!window.naver || !naver.maps) return;
        MAP.map = new naver.maps.Map("vs-map", { center: new naver.maps.LatLng(37.5205, 127.0205), zoom: 16 });
        try { MAP.cad = new naver.maps.CadastralLayer(); MAP.cad.setMap(MAP.map); } catch (e) {}
        naver.maps.Event.addListener(MAP.map, "click", function (e) {
          var latlng = e.coord;
          S.lat = latlng.lat(); S.lng = latlng.lng();
          loadParcel("", S.lat, S.lng);
        });
      });
    }
    // 로컬 저장 파라미터 (마지막 사업수지 가정)
    try {
      var saved = JSON.parse(localStorage.getItem(LS_PARAM) || "null");
      if (saved && saved.biz && saved.addr === (q.get("address") || "")) S.savedParams = saved;
    } catch (e) {}
  }

  window.addEventListener("DOMContentLoaded", init);
})(window, document);
