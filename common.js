(function (window) {
  "use strict";

  var PY = 3.305785;
  var CLIENT_ID = "mqwnedvvcz";
  var GEO_LS_KEY = "dealchecker_geo_v1";
  var SIDO_FULL = { "서울": "서울특별시", "경기": "경기도", "인천": "인천광역시" };

  var DC = {
    CLIENT_ID: CLIENT_ID,
    PY: PY,
    SIDO_FULL: SIDO_FULL,
    meta: null,
    deals: [],
    bySgg: {},
    byDong: {},
    byPnu: {},
    sggMap: {},
    dongMap: {},
    geoCache: {},
    geoFail: {},
    _dataPromise: null
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  DC.$ = $;
  DC.$$ = $$;

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  DC.esc = esc;

  function num(n) {
    if (n == null || isNaN(n)) return "-";
    return Math.round(n).toLocaleString("ko-KR");
  }
  DC.num = num;

  // price is in 만원
  function fmtEok(man) {
    if (man == null || isNaN(man) || man <= 0) return "-";
    var eok = man / 10000;
    if (eok >= 100) return Math.round(eok).toLocaleString("ko-KR") + "억";
    if (eok >= 10) return (Math.round(eok * 10) / 10).toFixed(1).replace(/\.0$/, "") + "억";
    return (Math.round(eok * 100) / 100).toFixed(2).replace(/\.?0+$/, "") + "억";
  }
  DC.fmtEok = fmtEok;

  function fmtEokFull(man) {
    if (man == null || isNaN(man) || man <= 0) return "-";
    return fmtEok(man) + "원";
  }
  DC.fmtEokFull = fmtEokFull;

  // man per pyeong
  function fmtPpp(manPerPy) {
    if (!manPerPy || isNaN(manPerPy) || manPerPy <= 0) return "-";
    if (manPerPy >= 10000) {
      return (manPerPy / 10000).toFixed(2).replace(/\.?0+$/, "") + "억원/평";
    }
    return Math.round(manPerPy).toLocaleString("ko-KR") + "만원/평";
  }
  DC.fmtPpp = fmtPpp;

  function fmtPppShort(manPerPy) {
    if (!manPerPy || isNaN(manPerPy) || manPerPy <= 0) return "-";
    if (manPerPy >= 10000) return (manPerPy / 10000).toFixed(2).replace(/\.?0+$/, "") + "억/평";
    return Math.round(manPerPy).toLocaleString("ko-KR") + "만/평";
  }
  DC.fmtPppShort = fmtPppShort;

  // Pyeong-only area formatter (no m2)
  function fmtArea(m2) {
    if (!m2 || m2 <= 0) return "-";
    var py = m2 / PY;
    return (Math.round(py * 10) / 10).toLocaleString("ko-KR") + "평";
  }
  DC.fmtArea = fmtArea;

  function median(arr) {
    var a = arr.filter(function (v) { return v != null && !isNaN(v) && v > 0; }).sort(function (x, y) { return x - y; });
    if (!a.length) return 0;
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  DC.median = median;

  function quantile(arr, q) {
    var a = arr.filter(function (v) { return v != null && !isNaN(v) && v > 0; }).sort(function (x, y) { return x - y; });
    if (!a.length) return 0;
    var pos = (a.length - 1) * q;
    var base = Math.floor(pos), rest = pos - base;
    return a[base + 1] !== undefined ? a[base] + rest * (a[base + 1] - a[base]) : a[base];
  }
  DC.quantile = quantile;

  function haversine(lat1, lng1, lat2, lng2) {
    var R = 6371000;
    var dLat = (lat2 - lat1) * Math.PI / 180;
    var dLng = (lng2 - lng1) * Math.PI / 180;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  DC.haversine = haversine;

  function kindBadge(kind) {
    if (kind === "토지") return { code: "토", cls: "land", label: "토지" };
    if (kind === "공장·창고" || (kind && kind.indexOf("창고") >= 0)) return { code: "창", cls: "wh", label: kind };
    return { code: "상", cls: "", label: kind || "상업업무용" };
  }
  DC.kindBadge = kindBadge;

  // Geo cache
  function loadGeoCache() {
    try { DC.geoCache = JSON.parse(localStorage.getItem(GEO_LS_KEY) || "{}") || {}; }
    catch (e) { DC.geoCache = {}; }
  }
  var _saveTimer = null;
  function saveGeoCache() {
    clearTimeout(_saveTimer);
    _saveTimer = setTimeout(function () {
      try {
        var ks = Object.keys(DC.geoCache);
        if (ks.length > 4500) {
          ks.slice(0, ks.length - 3500).forEach(function (k) { delete DC.geoCache[k]; });
        }
        localStorage.setItem(GEO_LS_KEY, JSON.stringify(DC.geoCache));
      } catch (e) {}
    }, 600);
  }
  DC.loadGeoCache = loadGeoCache;
  DC.getGeo = function (addr) { return DC.geoCache[addr] || null; };
  DC.setGeo = function (addr, lat, lng) {
    if (lat && lng) { DC.geoCache[addr] = [lat, lng]; saveGeoCache(); }
  };

  DC.geocode = function (addr, cb) {
    var cached = DC.geoCache[addr];
    if (cached && cached[0]) { cb(cached[0], cached[1]); return; }
    if (!window.naver || !naver.maps || !naver.maps.Service) { cb(null, null); return; }
    var done = false;
    var t = setTimeout(function () { if (!done) { done = true; cb(null, null); } }, 5000);
    try {
      naver.maps.Service.geocode({ query: addr }, function (status, resp) {
        if (done) return;
        done = true; clearTimeout(t);
        if (status === naver.maps.Service.Status.OK && resp && resp.v2 && resp.v2.addresses && resp.v2.addresses.length) {
          var a = resp.v2.addresses[0];
          var lat = parseFloat(a.y), lng = parseFloat(a.x);
          DC.setGeo(addr, lat, lng);
          cb(lat, lng);
        } else {
          DC.geoFail[addr] = 1;
          cb(null, null);
        }
      });
    } catch (e) {
      if (!done) { done = true; clearTimeout(t); cb(null, null); }
    }
  };

  DC.nearestDong = function (lat, lng) {
    var best = null, bestDist = 1e12;
    Object.keys(DC.dongMap).forEach(function (k) {
      var dm = DC.dongMap[k];
      if (!dm.lat || !dm.lng) return;
      var dist = haversine(lat, lng, dm.lat, dm.lng);
      if (dist < bestDist) { bestDist = dist; best = dm; }
    });
    return best;
  };

  DC.reverseGeocode = function (lat, lng, cb) {
    var vwKey = "7F2C87C8-D328-45AB-8FEE-5F46E457C8F9";
    function vwJsonp(url, timeoutMs, onRes) {
      var cbName = "_dcrg_" + Math.random().toString(36).slice(2);
      var sc = document.createElement("script");
      var finished = false;
      var timer = setTimeout(function () {
        if (finished) return;
        finished = true; cleanup(); onRes(null);
      }, timeoutMs || 3500);
      function cleanup() {
        clearTimeout(timer);
        if (sc.parentNode) sc.parentNode.removeChild(sc);
        try { delete window[cbName]; } catch (e) { window[cbName] = undefined; }
      }
      window[cbName] = function (res) {
        if (finished) return;
        finished = true; cleanup(); onRes(res);
      };
      sc.onerror = function () {
        if (finished) return;
        finished = true; cleanup(); onRes(null);
      };
      sc.src = url + (url.indexOf("?") >= 0 ? "&" : "?") + "callback=" + cbName;
      (document.head || document.body).appendChild(sc);
    }

    function afterVworld() {
      if (!window.naver || !naver.maps || !naver.maps.Service || !naver.maps.Service.reverseGeocode) {
        fallbackNominatim(); return;
      }
      tryNaver();
    }

    var vwUrl = "https://api.vworld.kr/req/address?service=address&request=getAddress&version=2.0&crs=epsg:4326&point=" +
      encodeURIComponent(lng + "," + lat) + "&format=json&type=both&zipcode=false&simple=false&key=" + encodeURIComponent(vwKey);
    vwJsonp(vwUrl, 3500, function (res) {
      var arr = res && res.response && res.response.status === "OK" && res.response.result;
      if (Array.isArray(arr) && arr.length) {
        var pItem = arr.find(function (x) { return x.type === "parcel"; });
        var rItem = arr.find(function (x) { return x.type === "road"; });
        var jibun = pItem && pItem.text ? pItem.text.trim() : "";
        var road = rItem && rItem.text ? rItem.text.trim() : "";
        if (jibun && /\d/.test(jibun)) {
          DC.setGeo(jibun, lat, lng);
          cb({ jibun: jibun, road: road, addr: jibun });
          return;
        }
      }
      var domain = location.hostname || "kjunhwan-snkk.github.io";
      var cadUrl = "https://api.vworld.kr/req/data?service=data&request=GetFeature&data=LP_PA_CBND_BUBUN&key=" +
        encodeURIComponent(vwKey) + "&domain=" + encodeURIComponent(domain) +
        "&geomFilter=POINT(" + encodeURIComponent(lng + " " + lat) + ")&format=json&size=1&page=1";
      vwJsonp(cadUrl, 3500, function (cRes) {
        var feat = cRes && cRes.response && cRes.response.result && cRes.response.result.featureCollection &&
          cRes.response.result.featureCollection.features && cRes.response.result.featureCollection.features[0];
        var props = feat && feat.properties;
        var addrText = props && (props.addr || "");
        if (addrText && /\d/.test(addrText)) {
          DC.setGeo(addrText, lat, lng);
          cb({ jibun: addrText, road: "", addr: addrText, pnu: props.pnu || "" });
          return;
        }
        afterVworld();
      });
    });
    return;

    function fallbackNominatim() {
      var done2 = false;
      var t2 = setTimeout(function () {
        if (done2) return;
        done2 = true;
        var dm = DC.nearestDong(lat, lng);
        if (dm) {
          var sFull = SIDO_FULL[dm.sido] || dm.sido;
          var a = sFull + " " + dm.sgName + " " + dm.name;
          cb({ jibun: a, road: "", addr: a, approx: true });
        } else { cb(null); }
      }, 3500);
      fetch("https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=" + encodeURIComponent(lat) + "&lon=" + encodeURIComponent(lng) + "&accept-language=ko&addressdetails=1")
        .then(function (r) { return r.json(); })
        .then(function (data) {
          if (done2) return;
          done2 = true; clearTimeout(t2);
          var ad = (data && data.address) || {};
          var sido = ad.city || ad.province || "";
          var sgg = ad.borough || ad.city_district || ad.county || "";
          var dong = ad.quarter || ad.neighbourhood || ad.suburb || ad.village || ad.town || "";
          var roadName = ad.road || "";
          var house = ad.house_number || "";
          var jibunParts = [sido, sgg, dong].filter(Boolean);
          var jibun = jibunParts.join(" ");
          var road = [sido, sgg, roadName, house].filter(Boolean).join(" ");
          if (!jibun) {
            var dm = DC.nearestDong(lat, lng);
            if (dm) jibun = (SIDO_FULL[dm.sido] || dm.sido) + " " + dm.sgName + " " + dm.name;
          }
          var addr = jibun || road;
          if (addr) {
            DC.setGeo(addr, lat, lng);
            cb({ jibun: jibun, road: road, addr: addr, approx: true });
          } else {
            cb(null);
          }
        })
        .catch(function () {
          if (done2) return;
          done2 = true; clearTimeout(t2);
          var dm = DC.nearestDong(lat, lng);
          if (dm) {
            var sFull = SIDO_FULL[dm.sido] || dm.sido;
            var a = sFull + " " + dm.sgName + " " + dm.name;
            cb({ jibun: a, road: "", addr: a, approx: true });
          } else { cb(null); }
        });
    }

    function tryNaver() {
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; fallbackNominatim(); } }, 3000);
      try {
      naver.maps.Service.reverseGeocode({
        coords: new naver.maps.LatLng(lat, lng),
        orders: [
          naver.maps.Service.OrderType.ADDR,
          naver.maps.Service.OrderType.ROAD_ADDR
        ].join(",")
      }, function (status, resp) {
        if (done) return;
        done = true; clearTimeout(t);
        if (status !== naver.maps.Service.Status.OK || !resp || !resp.v2) {
          fallbackNominatim(); return;
        }
        var v2 = resp.v2;
        var jibun = (v2.address && v2.address.jibunAddress) ? v2.address.jibunAddress.trim() : "";
        var road = (v2.address && v2.address.roadAddress) ? v2.address.roadAddress.trim() : "";
        if (!jibun && v2.results && v2.results.length) {
          var r = v2.results.find(function (x) { return x.name === "addr"; }) || v2.results[0];
          if (r && r.region) {
            var parts = [
              r.region.area1 && r.region.area1.name,
              r.region.area2 && r.region.area2.name,
              r.region.area3 && r.region.area3.name,
              r.region.area4 && r.region.area4.name
            ].filter(Boolean);
            if (r.land && r.land.number1) {
              var numStr = (r.land.type === "2" ? "산 " : "") + r.land.number1 + (r.land.number2 ? "-" + r.land.number2 : "");
              parts.push(numStr);
            }
            jibun = parts.join(" ");
          }
        }
        var addr = jibun || road;
        if (addr) {
          DC.setGeo(addr, lat, lng);
          cb({ jibun: jibun, road: road, addr: addr });
        } else {
          fallbackNominatim();
        }
      });
      } catch (e) {
        if (!done) { done = true; clearTimeout(t); fallbackNominatim(); }
      }
    }
  };

  DC.loadNaverMaps = function (cb) {
    if (window.naver && window.naver.maps) { cb(); return; }
    window.navermap_authFailure = function () {
      var el = document.getElementById("map-auth-err");
      if (el) el.hidden = false;
    };
    var sc = document.createElement("script");
    sc.src = "https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=" + encodeURIComponent(CLIENT_ID) + "&submodules=geocoder";
    sc.async = true;
    sc.onload = function () { cb(); };
    sc.onerror = function () {
      var el = document.getElementById("map-auth-err");
      if (el) el.hidden = false;
    };
    document.head.appendChild(sc);
  };

  DC.loadData = function () {
    if (DC._dataPromise) return DC._dataPromise;
    loadGeoCache();
    DC._dataPromise = fetch("data/meta.json", { cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (meta) {
        DC.meta = meta;
        meta.sgg.forEach(function (g) {
          DC.sggMap[g[0]] = { code: g[0], name: g[1], sido: g[2], n: g[3], lat: g[4], lng: g[5] };
        });
        Object.keys(meta.dongs).forEach(function (sgCode) {
          var sgg = DC.sggMap[sgCode];
          meta.dongs[sgCode].forEach(function (d) {
            DC.dongMap[d[0]] = {
              code: d[0], name: d[1], n: d[2], lat: d[3], lng: d[4],
              sgCode: sgCode, sgName: sgg ? sgg.name : "", sido: sgg ? sgg.sido : ""
            };
          });
        });
        return Promise.all((Array.isArray(meta.years) ? meta.years : Object.keys(meta.years)).map(function (y) {
          return fetch("data/deals_" + y + ".json").then(function (r) { return r.json(); });
        }));
      })
      .then(function (yearArrays) {
        var all = [];
        yearArrays.forEach(function (arr) {
          for (var i = 0; i < arr.length; i++) {
            var deal = toDeal(arr[i]);
            if (deal) all.push(deal);
          }
        });
        all.sort(function (a, b) { return a.d < b.d ? 1 : a.d > b.d ? -1 : b.p - a.p; });
        DC.deals = all;
        return DC;
      });
    return DC._dataPromise;
  };

  // 레코드 1건 → 화면용 객체. index=true면 bySgg/byDong/byPnu 색인에도 넣는다.
  function toDeal(r, index) {
    var dm = DC.dongMap[r[0]];
    if (!dm) return null;
    var price = r[7];
    var la = r[8] || 0;
    var ba = r[9] || 0;
    var lppp = la > 0 ? price / (la / PY) : 0;
    var bppp = ba > 0 ? price / (ba / PY) : 0;
    var sidoFull = SIDO_FULL[dm.sido] || dm.sido;
    var jibun = r[2] || "";
    var isSan = r[1] && r[1].length >= 11 && r[1].charAt(10) === "2";
    var jibunDisp = jibun ? ((isSan && jibun.indexOf("산") !== 0 ? "산 " : "") + jibun) : "";
    var shortA = dm.sgName + " " + dm.name + (jibunDisp ? " " + jibunDisp : "");
    var fullA = sidoFull + " " + shortA;
    var deal = {
      rid: r[0], pn: r[1] || "", j: jibunDisp, d: r[3], ym: r[3].slice(0, 7),
      k: r[4], u: r[5], yb: r[6] || 0, p: price, la: la, ba: ba,
      dt: r[10], by: r[11],
      sido: dm.sido, sg: dm.sgCode, sgName: dm.sgName, dn: dm.name,
      lat: dm.lat, lng: dm.lng,
      lppp: lppp, bppp: bppp,
      shortAddr: shortA, addr: fullA
    };
    if (index) {
      (DC.bySgg[dm.sgCode] = DC.bySgg[dm.sgCode] || []).push(deal);
      (DC.byDong[r[0]] = DC.byDong[r[0]] || []).push(deal);
      if (r[1]) (DC.byPnu[r[1]] = DC.byPnu[r[1]] || []).push(deal);
    }
    return deal;
  }

  // 2006~2021 장기 이력(지번 마스킹 자료) — 시장분석 전용. 지도/가격검토에는 넣지 않는다.
  DC.loadHistory = function () {
    if (DC._histPromise) return DC._histPromise;
    DC._histPromise = fetch("data/history/summary.json", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (sum) {
        if (!sum || !Array.isArray(sum.years) || !sum.years.length) { DC.history = []; return []; }
        return Promise.all(sum.years.map(function (y) {
          return fetch("data/history/deals_" + y + ".json").then(function (r) { return r.ok ? r.json() : []; });
        })).then(function (arrs) {
          var hist = [];
          arrs.forEach(function (arr) {
            for (var i = 0; i < arr.length; i++) {
              var deal = toDeal(arr[i], false);
              if (deal) { deal.hist = 1; hist.push(deal); }
            }
          });
          hist.sort(function (a, b) { return a.d < b.d ? 1 : a.d > b.d ? -1 : b.p - a.p; });
          DC.history = hist;
          DC.historyMeta = sum;
          return hist;
        });
      })
      .catch(function () { DC.history = []; return []; });
    return DC._histPromise;
  };

  DC.dealLatLng = function (d) {
    var g = DC.geoCache[d.addr];
    if (g && g[0]) return { lat: g[0], lng: g[1], exact: true };
    var h = 0;
    var s = d.pn || d.addr;
    for (var i = 0; i < s.length; i++) h = ((h << 5) - h) + s.charCodeAt(i);
    var dx = ((h & 0xff) / 255 - 0.5) * 0.0045;
    var dy = (((h >> 8) & 0xff) / 255 - 0.5) * 0.0055;
    return { lat: d.lat + dx, lng: d.lng + dy, exact: false };
  };

  // Global Nav Render (실거래 분석 브랜드 · 한글 메뉴)
  DC.renderNav = function (active, extraAddr) {
    var nav = document.getElementById("dc-nav");
    if (!nav) return;
    var addrParam = extraAddr ? ("?address=" + encodeURIComponent(extraAddr)) : "";
    var items = [
      { id: "home", href: "index.html", label: "홈", icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>' },
      { id: "transactions", href: "transactions.html", label: "실거래", icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h6M7 17h4"/></svg>' },
      { id: "dealcheck", href: "address.html" + addrParam + (addrParam ? "&tab=dealcheck" : "?tab=dealcheck"), label: "가격검토", icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>' },
      { id: "volume", href: "volume.html" + addrParam, label: "볼륨스터디α", shortLabel: "볼륨", icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 8l9-4 9 4-9 4-9-4z"/><path d="M3 8v8l9 4 9-4V8"/><path d="M3 12l9 4 9-4"/></svg>' },
      { id: "stats", href: "stats.html", label: "시장분석", icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>' }
    ];
    nav.className = "dc-nav";
    nav.innerHTML =
      '<div class="dc-nav-left">' +
        '<a class="dc-logo" href="index.html" style="flex-direction:row;align-items:center;gap:8px">' +
          '<svg width="28" height="28" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
            '<rect width="32" height="32" rx="9" fill="#112b23"/>' +
            '<path d="M8 23V14.5L13 11V23H8Z" fill="#7ec9a2"/>' +
            '<path d="M14.5 23V8.5L20.5 6.5V23H14.5Z" fill="#006839"/>' +
            '<path d="M22 23V13L25.5 14.5V23H22Z" fill="#cce3d6"/>' +
            '<path d="M7 24.5H26" stroke="#cce3d6" stroke-width="1.6" stroke-linecap="round"/>' +
          '</svg>' +
          '<span style="display:flex;flex-direction:column;justify-content:center;line-height:1">' +
            '<span class="dc-logo-title">실거래 분석</span>' +
          '</span>' +
        '</a>' +
        '<div class="dc-menu">' +
          items.map(function (it) {
            return '<a href="' + it.href + '" class="' + (active === it.id ? "active" : "") + (it.shortLabel ? " has-short" : "") + '">' + it.icon +
              '<span class="nav-full">' + it.label + '</span>' +
              (it.shortLabel ? '<span class="nav-short">' + it.shortLabel + '</span>' : '') + '</a>';
          }).join("") +
        '</div>' +
      '</div>' +
      '<div class="dc-nav-right">' +
        '<span class="dc-by-credit">by 김준환</span>' +
      '</div>';
  };

  // Building & Deal Detail Modal:
  // Left col: 매매가 / 토지 평단가 / 건물 평단가
  // Right col: 토지 면적 / 연면적 / 규모 (PNU 제외, 평 단위만)
  DC.openDetailModal = function (d) {
    if (!d) return;
    var existing = document.getElementById("dc-detail-modal");
    if (existing) existing.remove();
    var hist = (d.pn && DC.byPnu[d.pn]) ? DC.byPnu[d.pn].slice().sort(function (a, b) { return a.d < b.d ? 1 : -1; }) : [d];
    var b = kindBadge(d.k);
    var div = document.createElement("div");
    div.id = "dc-detail-modal";
    div.className = "dc-modal-backdrop";
    div.innerHTML =
      '<div class="dc-modal" role="dialog" aria-modal="true">' +
        '<div class="dc-modal-head">' +
          '<div>' +
            '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:5px">' +
              '<span class="dc-chip ' + b.cls + '">' + esc(b.label) + '</span>' +
              (d.dt ? '<span class="dc-chip gray">' + esc(d.dt) + '</span>' : '') +
              (d.by ? '<span class="dc-chip gray">매수 ' + esc(d.by) + '</span>' : '') +
            '</div>' +
            '<h3 style="font-size:18px;font-weight:800;color:var(--brand-navy)">' + esc(d.addr) + '</h3>' +
            '<p style="font-size:12px;color:var(--muted);margin-top:2px">' + esc(d.u || '용도 미상') + ' · 계약일 ' + esc(d.d) + '</p>' +
          '</div>' +
          '<button class="dc-modal-close" aria-label="닫기">×</button>' +
        '</div>' +
        '<div class="dc-modal-grid">' +
          '<div class="dc-modal-cell"><span>매매가</span><strong class="num" style="color:var(--brand-navy);font-size:17px">' + fmtEokFull(d.p) + '</strong></div>' +
          '<div class="dc-modal-cell"><span>토지 면적</span><strong class="num">' + fmtArea(d.la) + '</strong></div>' +
          '<div class="dc-modal-cell"><span>토지 평단가</span><strong class="num" style="color:var(--brand-blue)">' + fmtPpp(d.lppp) + '</strong></div>' +
          '<div class="dc-modal-cell"><span>건물 규모 (연면적)</span><strong class="num">' + (d.ba > 0 ? fmtArea(d.ba) : (d.k === '토지' ? '토지만 거래' : '-')) + '</strong></div>' +
          '<div class="dc-modal-cell"><span>건물 평단가</span><strong class="num" style="color:var(--brand-blue)">' + (d.ba > 0 ? fmtPpp(d.bppp) : '-') + '</strong></div>' +
          '<div class="dc-modal-cell"><span>건축 연도 (준공)</span><strong>' + (d.yb ? d.yb + '년 준공' + (d.yb <= 2026 ? ' (' + (2026 - d.yb) + '년차)' : '') : (d.k === '토지' ? '-' : '확인 필요')) + '</strong></div>' +
        '</div>' +
        '<div class="dc-modal-hist">' +
          '<h4>동일 필지 거래이력 (' + hist.length + '건)</h4>' +
          hist.map(function (h) {
            return '<div class="dc-modal-hist-row">' +
              '<span><strong>' + esc(h.d) + '</strong> · ' + esc(h.dt || '-') + '</span>' +
              '<span class="num"><strong>' + fmtEokFull(h.p) + '</strong> (' + fmtPppShort(h.lppp) + ')</span>' +
            '</div>';
          }).join("") +
        '</div>' +
        '<div class="dc-modal-foot">' +
          '<button class="dc-btn" id="dc-m-close-btn">닫기</button>' +
          '<a class="dc-btn dc-btn-navy" href="address.html?address=' + encodeURIComponent(d.addr) + '">주소 요약 · 가격검토 보기 →</a>' +
        '</div>' +
      '</div>';
    document.body.appendChild(div);
    function close() { div.remove(); }
    div.querySelector(".dc-modal-close").onclick = close;
    div.querySelector("#dc-m-close-btn").onclick = close;
    div.onclick = function (e) { if (e.target === div) close(); };
  };

  // Deal Card HTML helper (평 단위 통일, 연면적·건물 평단가 명확 분리)
  DC.renderDealCard = function (d, opts) {
    opts = opts || {};
    var b = kindBadge(d.k);
    var distHtml = opts.dist != null ? '<span class="dc-chip gray">' + Math.round(opts.dist) + 'm</span>' : '';
    var numBadge = opts.num != null ? '<span class="deal-num-badge">' + opts.num + '</span>' : '';
    return '<article class="deal-card ' + (opts.active ? 'active' : '') + '" data-pnu="' + esc(d.pn) + '" data-d="' + esc(d.d) + '">' +
      '<div class="deal-card-top">' +
        '<div class="deal-card-title-wrap">' +
          numBadge +
          '<span class="deal-card-addr" title="' + esc(d.addr) + '">' + esc(d.shortAddr) + '</span>' +
        '</div>' +
        '<button type="button" class="deal-detail-btn" data-action="detail">상세</button>' +
      '</div>' +
      '<div class="deal-price-row">' +
        '<span class="deal-price num">' + fmtEokFull(d.p) + '</span>' +
        '<span class="deal-date">' + esc(d.d) + ' ' + distHtml + '</span>' +
      '</div>' +
      '<div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:8px">' +
        '<span class="dc-chip ' + b.cls + '">' + esc(b.label) + '</span>' +
        (d.dt ? '<span class="dc-chip gray">' + esc(d.dt) + '</span>' : '') +
        (d.u ? '<span class="dc-chip gray">' + esc(d.u) + '</span>' : '') +
      '</div>' +
      '<div class="deal-spec-grid">' +
        '<span class="deal-spec-k">토지</span><span class="deal-spec-v num">' + fmtArea(d.la) + (d.lppp ? ' · 평당 <strong>' + fmtPpp(d.lppp) + '</strong>' : '') + '</span>' +
        '<span class="deal-spec-k">건물 규모</span><span class="deal-spec-v num">' + (d.ba > 0 ? fmtArea(d.ba) + (d.bppp ? ' · 평당 <strong>' + fmtPpp(d.bppp) + '</strong>' : '') : (d.k === '토지' ? '토지만 거래' : '-')) + '</span>' +
        '<span class="deal-spec-k">건축 연도</span><span class="deal-spec-v">' + (d.yb ? d.yb + '년 준공' + (d.yb <= 2026 ? ' (' + (2026 - d.yb) + '년차)' : '') : (d.k === '토지' ? '-' : '준공연도 미상')) + '</span>' +
      '</div>' +
      (opts.hideSummaryLink ? '' :
        '<div class="deal-card-foot">' +
          '<a class="deal-summary-link" href="address.html?address=' + encodeURIComponent(d.addr) + '">주소 요약 보기 →</a>' +
          '<a class="deal-summary-link" href="address.html?address=' + encodeURIComponent(d.addr) + '&tab=dealcheck">가격검토 →</a>' +
        '</div>') +
    '</article>';
  };

  // Search Autocomplete
  DC.attachAutocomplete = function (inputEl, suggestEl, onPick) {
    if (!inputEl || !suggestEl) return;
    function render(q) {
      q = (q || "").trim();
      if (!q || !DC.deals.length) { suggestEl.hidden = true; return; }
      var qLower = q.toLowerCase();
      var matches = [];
      var seenAddr = {};
      for (var i = 0; i < DC.deals.length && matches.length < 8; i++) {
        var d = DC.deals[i];
        if (seenAddr[d.addr]) continue;
        if (d.addr.toLowerCase().indexOf(qLower) >= 0 || d.shortAddr.toLowerCase().indexOf(qLower) >= 0) {
          seenAddr[d.addr] = 1;
          matches.push(d);
        }
      }
      if (!matches.length) { suggestEl.hidden = true; return; }
      suggestEl.innerHTML = matches.map(function (d) {
        return '<div class="dc-suggest-item" data-addr="' + esc(d.addr) + '">' +
          '<b>' + esc(d.addr) + '</b>' +
          '<small class="num">' + fmtEokFull(d.p) + ' · ' + esc(d.d) + '</small>' +
        '</div>';
      }).join("");
      suggestEl.hidden = false;
      $$(".dc-suggest-item", suggestEl).forEach(function (el) {
        el.onmousedown = function (e) {
          e.preventDefault();
          var addr = el.getAttribute("data-addr");
          inputEl.value = addr;
          suggestEl.hidden = true;
          onPick(addr);
        };
      });
    }
    inputEl.addEventListener("input", function () { render(inputEl.value); });
    inputEl.addEventListener("focus", function () { if (inputEl.value.trim()) render(inputEl.value); });
    inputEl.addEventListener("blur", function () { setTimeout(function () { suggestEl.hidden = true; }, 160); });
  };

  // ValueMap-style Year Filter (2006 ~ current year)
  var curMaxYear = new Date().getFullYear();
  if (curMaxYear < 2026) curMaxYear = 2026;
  DC.ALL_YEARS = [];
  for (var yr = curMaxYear; yr >= 2006; yr--) DC.ALL_YEARS.push(yr);

  DC.makeYearSet = function (mode) {
    var set = {};
    if (mode === "all") {
      DC.ALL_YEARS.forEach(function (y) { set[y] = true; });
      return set;
    }
    var n = parseInt(mode, 10) || 1;
    for (var i = 0; i < n && i < DC.ALL_YEARS.length; i++) set[DC.ALL_YEARS[i]] = true;
    return set;
  };

  DC.formatYearLabel = function (set) {
    var ys = DC.ALL_YEARS.filter(function (y) { return !!set[y]; });
    if (!ys.length) return "연도 선택";
    if (ys.length === DC.ALL_YEARS.length) return "전체 (2006~" + DC.ALL_YEARS[0] + ")";
    if (ys.length === 1) return ys[0] + "년";
    var minY = ys[ys.length - 1], maxY = ys[0];
    var contiguous = (maxY - minY + 1) === ys.length;
    if (contiguous && maxY === DC.ALL_YEARS[0]) return "최근 " + ys.length + "년 (" + minY + "~)";
    if (contiguous) return minY + "~" + maxY + " (" + ys.length + "년)";
    return ys[0] + "년 외 " + (ys.length - 1) + "개";
  };

  DC.mountYearFilter = function (btnEl, opts) {
    if (!btnEl) return null;
    var selected = Object.assign({}, opts.selected || DC.makeYearSet(1));
    var popEl = null;

    function updateBtn() {
      btnEl.textContent = (opts.prefix || "") + DC.formatYearLabel(selected);
    }
    updateBtn();

    function closePop() {
      if (popEl) { popEl.remove(); popEl = null; }
      document.removeEventListener("mousedown", onOutside);
    }
    function onOutside(e) {
      if (popEl && !popEl.contains(e.target) && e.target !== btnEl && !btnEl.contains(e.target)) {
        closePop();
      }
    }

    function openPop() {
      if (popEl) { closePop(); return; }
      var draft = Object.assign({}, selected);
      popEl = document.createElement("div");
      popEl.className = "dc-yr-pop";

      function renderPop() {
        var cnt = DC.ALL_YEARS.filter(function (y) { return !!draft[y]; }).length;
        popEl.innerHTML =
          '<div class="dc-yr-pop-head">' +
            '<strong>거래연도 선택 (2006~' + DC.ALL_YEARS[0] + ')</strong>' +
            '<button type="button" class="dc-modal-close" id="dc-yr-x" style="width:26px;height:26px;font-size:15px">×</button>' +
          '</div>' +
          '<div class="dc-yr-pop-hint">연도를 클릭해 선택·해제하거나, 더블클릭으로 해당 연도만 바로 봅니다.</div>' +
          '<div class="dc-yr-presets">' +
            '<button type="button" class="dc-yr-preset" data-p="all">전체(2006~)</button>' +
            '<button type="button" class="dc-yr-preset" data-p="1">최근 1년</button>' +
            '<button type="button" class="dc-yr-preset" data-p="2">2년</button>' +
            '<button type="button" class="dc-yr-preset" data-p="3">3년</button>' +
            '<button type="button" class="dc-yr-preset" data-p="5">5년</button>' +
            '<button type="button" class="dc-yr-preset" data-p="none">해제</button>' +
          '</div>' +
          '<div class="dc-yr-grid">' +
            DC.ALL_YEARS.map(function (y) {
              return '<button type="button" class="dc-yr-chip' + (draft[y] ? ' on' : '') + '" data-y="' + y + '">' + y + '</button>';
            }).join("") +
          '</div>' +
          '<div class="dc-yr-foot">' +
            '<span class="dc-yr-foot-cnt num">' + cnt + '개 연도 선택됨</span>' +
            '<div style="display:flex;gap:6px">' +
              '<button type="button" class="dc-btn" id="dc-yr-cancel" style="height:30px;padding:0 10px;font-size:12px">취소</button>' +
              '<button type="button" class="dc-btn dc-btn-navy" id="dc-yr-apply" style="height:30px;padding:0 14px;font-size:12px">적용</button>' +
            '</div>' +
          '</div>';

        $("#dc-yr-x", popEl).onclick = closePop;
        $("#dc-yr-cancel", popEl).onclick = closePop;
        $("#dc-yr-apply", popEl).onclick = function () {
          var any = DC.ALL_YEARS.some(function (y) { return !!draft[y]; });
          if (!any) { draft[DC.ALL_YEARS[0]] = true; }
          selected = Object.assign({}, draft);
          updateBtn();
          closePop();
          if (opts.onApply) opts.onApply(Object.assign({}, selected));
        };
        $$(".dc-yr-preset", popEl).forEach(function (b) {
          b.onclick = function () {
            var p = b.getAttribute("data-p");
            draft = p === "none" ? {} : DC.makeYearSet(p);
            renderPop();
          };
        });
        $$(".dc-yr-chip", popEl).forEach(function (b) {
          var y = parseInt(b.getAttribute("data-y"), 10);
          b.onclick = function () {
            if (draft[y]) delete draft[y]; else draft[y] = true;
            renderPop();
          };
          b.ondblclick = function () {
            draft = {}; draft[y] = true;
            selected = Object.assign({}, draft);
            updateBtn();
            closePop();
            if (opts.onApply) opts.onApply(Object.assign({}, selected));
          };
        });
      }

      renderPop();
      document.body.appendChild(popEl);

      var rect = btnEl.getBoundingClientRect();
      var pw = popEl.offsetWidth || 336;
      var ph = popEl.offsetHeight || 360;
      var left = Math.min(rect.left, window.innerWidth - pw - 12);
      if (left < 12) left = 12;
      var top = rect.bottom + 6;
      if (top + ph > window.innerHeight - 12) {
        top = Math.max(12, rect.top - ph - 6);
      }
      popEl.style.left = left + "px";
      popEl.style.top = top + "px";
      setTimeout(function () { document.addEventListener("mousedown", onOutside); }, 10);
    }

    btnEl.addEventListener("click", openPop);
    return {
      setSelected: function (newSet) { selected = Object.assign({}, newSet); updateBtn(); },
      getSelected: function () { return Object.assign({}, selected); }
    };
  };

  window.DC = DC;
})(window);
