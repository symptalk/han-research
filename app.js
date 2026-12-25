/* =====================================================================
 * HAN RESEARCH · 이벤트 드리븐 실험실 — v1 app
 * 40만 원 실험 계좌 전용 · pure static (localStorage + JSON export/import)
 * ===================================================================== */
(function () {
  'use strict';

  var DATA = window.HAN_HUB_DATA;
  var CFG = DATA.config;
  var KEY = CFG.storageKey;

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ─────────────────────────── utils ─────────────────────────── */
  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  var nf0 = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 });
  function fmtInt(n) { return nf0.format(Math.round(Number(n) || 0)); }
  function fmt(n, d) {
    if (d === undefined) d = 2;
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    return n.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function won(n) { return (typeof n === 'number' && isFinite(n)) ? fmtInt(n) + '원' : '—'; }
  function pct(n, d) {
    if (d === undefined) d = 1;
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(d) + '%';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function parseNum(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    var s = String(v).replace(/,/g, '').trim();
    if (s === '') return null;
    var n = Number(s);
    return isFinite(n) ? n : null;
  }
  function numOr(v, d) { var n = parseNum(v); return n === null ? d : n; }
  function nowISO() { return new Date().toISOString(); }
  function kst(iso) {
    var d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) return '—';
    var p = new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    }).formatToParts(d);
    var g = function (t) { var f = p.filter(function (x) { return x.type === t; })[0]; return f ? f.value : ''; };
    return g('year') + '-' + g('month') + '-' + g('day') + ' ' + g('hour') + ':' + g('minute') + ' KST';
  }
  function todayString() {
    var p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    return p.replace(/\//g, '-');
  }
  function kstMonthDay(iso) {
    var d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) return null;
    var p = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit' }).formatToParts(d);
    var g = function (t) { var f = p.filter(function (x) { return x.type === t; })[0]; return f ? f.value : ''; };
    return g('month') + '-' + g('day');
  }
  function mdOf(s) {
    if (typeof s !== 'string' || !s) return null;
    var m = s.match(/^\d{4}-(\d{2})-(\d{2})/);
    if (m) return m[1] + '-' + m[2];
    var t = Date.parse(s);
    if (isFinite(t)) return kstMonthDay(s);
    var m2 = s.match(/(\d{1,2})[\/.\-](\d{1,2})/);
    return m2 ? ('0' + m2[1]).slice(-2) + '-' + ('0' + m2[2]).slice(-2) : null;
  }
  function parseAsOfTs(s) {
    if (typeof s !== 'string' || !s.trim()) return null;
    var t = Date.parse(s.trim());
    if (isFinite(t)) return t;
    var m = s.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})(?:\D+(\d{1,2})[:.](\d{2}))?/);
    if (m) {
      var d = new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
      return isNaN(d.getTime()) ? null : d.getTime();
    }
    return null;
  }
  function asOfLabel(s) {
    if (typeof s !== 'string' || !s.trim()) return '';
    return isFinite(Date.parse(s.trim())) ? kst(s) : s;
  }
  function shortWon(n) {
    n = Math.round(Number(n) || 0);
    if (n >= 1e8) {
      var eok = Math.floor(n / 1e8);
      var man = Math.round((n % 1e8) / 1e4);
      return man ? eok + '억 ' + fmtInt(man) + '만 원' : eok + '억 원';
    }
    if (n >= 1e4) {
      var m = n / 1e4;
      return (Number.isInteger(m) ? fmtInt(m) : fmt(m, 1)) + '만 원';
    }
    return fmtInt(n) + '원';
  }

  /* ─────────────────────────── state ─────────────────────────── */
  /* v3 유니버스 마이그레이션 버전 — 예전 localStorage(7종목)에 없던 시드 종목을 1회만 병합 */
  var UNIVERSE_VERSION = 2;

  function freshState() {
    var snap = DATA.crisis.snapshot;
    return {
      version: 1,
      watchlistUniverseVersion: UNIVERSE_VERSION,
      experiment: { seed: DATA.experiment.seed, simTarget: DATA.experiment.simTarget },
      crisis: {
        values: Object.assign({}, snap.values),
        asOf: snap.as_of,
        source: snap.source,
        customAt: null,
        krwFetch: null,
        lastAutoSnapshot: null,
        autoStale: []
      },
      watchlist: DATA.watchlist.map(function (w) {
        return Object.assign({}, w, { eventType: 'review', filters: [false, false, false], editedAt: null, autoAsOf: null });
      }),
      calc: { ticker: DATA.calc.ticker, peak: null, budget: DATA.calc.budget, capPct: DATA.calc.capPct },
      kelly: { winRatePct: DATA.kelly.winRatePct, avgWinPct: DATA.kelly.avgWinPct, avgLossPct: DATA.kelly.avgLossPct, mode: DATA.kelly.mode, source: null },
      ai: { asOf: null, meta: null, model: null, backtest: {}, news: {}, spcxLog: null },
      journal: [],
      journalSeq: 0,
      trackRecord: DATA.trackRecord.map(function (t) { return Object.assign({}, t); })
    };
  }

  function normalizeWatch(w) {
    if (!w || typeof w !== 'object' || !w.code) return null;
    var code = String(w.code).trim().toUpperCase();
    if (!code) return null;
    return {
      code: code,
      name: String(w.name || code).slice(0, 40),
      market: String(w.market || ''),
      currency: w.currency === 'KRW' ? 'KRW' : 'USD',
      sector: typeof w.sector === 'string' ? w.sector : null,
      watchOnly: !!w.watchOnly,
      ipoDate: typeof w.ipoDate === 'string' ? w.ipoDate : null,
      price: parseNum(w.price),
      peak: parseNum(w.peak),
      priceAsOf: typeof w.priceAsOf === 'string' ? w.priceAsOf : null,
      priceSource: typeof w.priceSource === 'string' ? w.priceSource : null,
      ma200: parseNum(w.ma200),
      above200: (typeof w.above200 === 'boolean') ? w.above200 : null,
      ma200Dev: parseNum(w.ma200Dev),
      eventType: ['temporary', 'review', 'structural'].indexOf(w.eventType) >= 0 ? w.eventType : 'review',
      filters: [0, 1, 2].map(function (i) { return !!(w.filters && w.filters[i]); }),
      editedAt: typeof w.editedAt === 'string' ? w.editedAt : null,
      autoAsOf: typeof w.autoAsOf === 'string' ? w.autoAsOf : null
    };
  }

  function seedMeta(code) {
    for (var i = 0; i < DATA.watchlist.length; i++) if (DATA.watchlist[i].code === code) return DATA.watchlist[i];
    return null;
  }

  /* 시드 유니버스 병합 — 기존 사용자의 가격·필터·편집·추가 종목은 그대로 두고
   * (1) 섹터·관찰전용 같은 메타는 항상 보강, (2) 새 시드 종목은 1회만 추가, (3) 순서는 섹터 순으로 정렬. */
  function mergeSeedWatchlist(list, seenVersion) {
    var byCode = {}, seedOrder = {};
    list.forEach(function (w) { byCode[w.code] = w; });
    DATA.watchlist.forEach(function (s, i) { seedOrder[s.code] = i; });
    list.forEach(function (w) {
      var s = seedMeta(w.code);
      if (!s) return;
      if (!w.sector) w.sector = s.sector || null;
      if (s.watchOnly) { w.watchOnly = true; if (!w.ipoDate && s.ipoDate) w.ipoDate = s.ipoDate; }
      if ((!w.name || w.name === w.code) && s.name) w.name = s.name;
      if (!w.market && s.market) w.market = s.market;
    });
    var out = list.slice();
    if (seenVersion !== UNIVERSE_VERSION) {
      DATA.watchlist.forEach(function (s) {
        if (byCode[s.code]) return;
        var item = normalizeWatch(Object.assign({}, s, { eventType: 'review', filters: [false, false, false], editedAt: null, autoAsOf: null }));
        if (item) out.push(item);
      });
    }
    out.sort(function (a, b) {
      var ia = seedOrder[a.code], ib = seedOrder[b.code];
      if (ia !== undefined && ib !== undefined) return ia - ib;
      if (ia !== undefined) return -1;
      if (ib !== undefined) return 1;
      return 0;
    });
    return out;
  }

  function normalizeEntry(e) {
    if (!e || typeof e !== 'object' || !e.id) return null;
    return {
      id: String(e.id),
      round: Math.max(1, Math.round(numOr(e.round, 1))),
      ticker: String(e.ticker || '').slice(0, 60),
      entryDate: typeof e.entryDate === 'string' ? e.entryDate : '',
      strategy: ['event', 'trend', 'crisis'].indexOf(e.strategy) >= 0 ? e.strategy : 'event',
      amount: parseNum(e.amount),
      avgPrice: parseNum(e.avgPrice),
      thesis: String(e.thesis || ''),
      stopPlan: String(e.stopPlan || ''),
      takePlan: String(e.takePlan || ''),
      status: ['holding', 'watch', 'take', 'stop'].indexOf(e.status) >= 0 ? e.status : 'holding',
      resultPct: parseNum(e.resultPct),
      memo: String(e.memo || ''),
      createdAt: typeof e.createdAt === 'string' ? e.createdAt : nowISO(),
      updatedAt: typeof e.updatedAt === 'string' ? e.updatedAt : nowISO()
    };
  }

  function normalizeTrack(t) {
    if (!t || typeof t !== 'object') return null;
    return {
      year: Math.round(numOr(t.year, 0)),
      start: Math.max(0, numOr(t.start, 0)),
      end: Math.max(0, numOr(t.end, 0)),
      note: String(t.note || '')
    };
  }

  function hydrate(raw) {
    var base = freshState();
    if (!raw || typeof raw !== 'object') return base;

    if (raw.experiment && typeof raw.experiment === 'object') {
      base.experiment.seed = Math.max(0, numOr(raw.experiment.seed, base.experiment.seed));
      base.experiment.simTarget = Math.max(0, numOr(raw.experiment.simTarget, base.experiment.simTarget));
    }
    if (raw.crisis && typeof raw.crisis === 'object') {
      var rv = raw.crisis.values || {};
      Object.keys(base.crisis.values).forEach(function (k) {
        if (k in rv) base.crisis.values[k] = parseNum(rv[k]);
      });
      if (typeof raw.crisis.asOf === 'string') base.crisis.asOf = raw.crisis.asOf;
      if (typeof raw.crisis.source === 'string') base.crisis.source = raw.crisis.source;
      base.crisis.customAt = typeof raw.crisis.customAt === 'string' ? raw.crisis.customAt : null;
      base.crisis.krwFetch = (raw.crisis.krwFetch && typeof raw.crisis.krwFetch === 'object') ? raw.crisis.krwFetch : null;
      base.crisis.lastAutoSnapshot = typeof raw.crisis.lastAutoSnapshot === 'string' ? raw.crisis.lastAutoSnapshot : null;
      base.crisis.autoStale = Array.isArray(raw.crisis.autoStale) ? raw.crisis.autoStale.filter(function (k) { return typeof k === 'string'; }) : [];
    }
    if (Array.isArray(raw.watchlist)) {
      base.watchlist = raw.watchlist.map(normalizeWatch).filter(Boolean);
    }
    base.watchlist = mergeSeedWatchlist(base.watchlist, raw.watchlistUniverseVersion);
    base.watchlistUniverseVersion = UNIVERSE_VERSION;
    if (raw.calc && typeof raw.calc === 'object') {
      base.calc.ticker = typeof raw.calc.ticker === 'string' ? raw.calc.ticker : base.calc.ticker;
      base.calc.peak = parseNum(raw.calc.peak);
      base.calc.budget = Math.max(0, numOr(raw.calc.budget, base.calc.budget));
      base.calc.capPct = clamp(numOr(raw.calc.capPct, base.calc.capPct), 0, 80);
    }
    if (raw.kelly && typeof raw.kelly === 'object') {
      base.kelly.winRatePct = clamp(numOr(raw.kelly.winRatePct, base.kelly.winRatePct), 0, 100);
      base.kelly.avgWinPct = Math.max(0, numOr(raw.kelly.avgWinPct, base.kelly.avgWinPct));
      base.kelly.avgLossPct = Math.max(0, numOr(raw.kelly.avgLossPct, base.kelly.avgLossPct));
      base.kelly.mode = ['quarter', 'half', 'full'].indexOf(raw.kelly.mode) >= 0 ? raw.kelly.mode : base.kelly.mode;
      var ks = raw.kelly.source;
      if (ks && typeof ks === 'object' && ks.code) {
        base.kelly.source = {
          code: String(ks.code).slice(0, 20),
          label: String(ks.label || (ks.code + ' 5Y 보정 승률')).slice(0, 60),
          winRate: parseNum(ks.winRate),
          n: parseNum(ks.n),
          at: typeof ks.at === 'string' ? ks.at : null
        };
      }
    }
    if (raw.ai && typeof raw.ai === 'object') {
      base.ai = {
        asOf: typeof raw.ai.asOf === 'string' ? raw.ai.asOf : null,
        meta: (raw.ai.meta && typeof raw.ai.meta === 'object') ? raw.ai.meta : null,
        model: (raw.ai.model && typeof raw.ai.model === 'object') ? raw.ai.model : null,
        backtest: (raw.ai.backtest && typeof raw.ai.backtest === 'object') ? raw.ai.backtest : {},
        news: (raw.ai.news && typeof raw.ai.news === 'object') ? raw.ai.news : {},
        spcxLog: (raw.ai.spcxLog && typeof raw.ai.spcxLog === 'object') ? raw.ai.spcxLog : null
      };
    }
    if (Array.isArray(raw.journal)) base.journal = raw.journal.map(normalizeEntry).filter(Boolean);
    base.journalSeq = Math.max(numOr(raw.journalSeq, 0), base.journal.reduce(function (m, e) { return Math.max(m, e.round || 0); }, 0));
    if (Array.isArray(raw.trackRecord)) base.trackRecord = raw.trackRecord.map(normalizeTrack).filter(Boolean);
    return base;
  }

  var state = null;
  var lastSavedAt = null;
  /* watchlist accordion / filter UI state — in-memory only, never persisted to localStorage */
  var watchUI = { sector: 'all', filter: 'all', trend: 'all', open: {} };

  function loadState() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { raw = null; }
    return raw ? hydrate(raw) : freshState();
  }
  function saveNow() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      lastSavedAt = nowISO();
    } catch (e) { /* storage unavailable / quota */ }
  }

  /* ─────────────────────────── MODULE 3 · crisis ─────────────────────────── */
  var CRISIS_FN = {
    rates: function (v) { return clamp((v.us10y - 3.5) / 2.5 * 100, 0, 100) + clamp((v.dxy - 97) / 12 * 100, 0, 100); },
    ndx: function (v) { return clamp((5 - v.ndx_dev) / 15 * 200, 0, 200); },
    krw: function (v) { return clamp((v.usdkrw - 1250) / 250 * 200, 0, 200); },
    spx: function (v) { return clamp(-v.spx_dd / 20 * 200, 0, 200); },
    vix: function (v) { return clamp((v.vix - 12) / 28 * 200, 0, 200); }
  };

  function stageOf(total) {
    var st = DATA.crisis.stages;
    for (var i = 0; i < st.length; i++) if (total >= st[i].min && total <= st[i].max) return st[i];
    return st[st.length - 1];
  }

  function crisisCompute(values) {
    var subs = [], missing = [], total = 0;
    DATA.crisis.indicators.forEach(function (ind) {
      var miss = ind.inputs.filter(function (k) { return parseNum(values[k]) === null; });
      if (miss.length) {
        subs.push({ id: ind.id, name: ind.name, max: ind.max, formula: ind.formula, raw: null, score: null, miss: miss });
        missing = missing.concat(miss);
        return;
      }
      var v = {};
      ind.inputs.forEach(function (k) { v[k] = parseNum(values[k]); });
      var raw = CRISIS_FN[ind.id](v);
      var score = clamp(Math.round(raw), 0, ind.max);
      subs.push({ id: ind.id, name: ind.name, max: ind.max, formula: ind.formula, raw: raw, score: score, miss: [] });
      total += score;
    });
    total = clamp(total, 0, 1000);
    return { subs: subs, missing: missing, total: total, stage: stageOf(total) };
  }

  function fieldScore(key, values) {
    for (var i = 0; i < DATA.crisis.indicators.length; i++) {
      var ind = DATA.crisis.indicators[i];
      if (ind.inputs.indexOf(key) < 0) continue;
      if (ind.inputs.some(function (k) { return parseNum(values[k]) === null; })) return null;
      if (ind.inputs.length === 1) {
        var v = {}; v[key] = parseNum(values[key]);
        return CRISIS_FN[ind.id](v);
      }
      // rates: 10년물 100 + 달러 100
      if (key === 'us10y') return clamp((parseNum(values.us10y) - 3.5) / 2.5 * 100, 0, 100);
      if (key === 'dxy') return clamp((parseNum(values.dxy) - 97) / 12 * 100, 0, 100);
    }
    return null;
  }

  function buildCrisisInputs() {
    var host = $('#crisisInputs');
    if (!host) return;
    var html = '';
    DATA.crisis.indicators.forEach(function (ind) {
      html += '<div class="ind-group" data-ind="' + ind.id + '">';
      html += '<div class="ind-title"><span>' + esc(ind.name) + '</span><span class="ind-max">' + ind.max + '점 만점 · <b data-pv="' + ind.id + '">—</b></span></div>';
      DATA.crisis.fields.forEach(function (f) {
        if (f.group !== ind.id) return;
        html += '<div class="in-row"><label for="in-' + f.key + '">' + esc(f.label) + '</label>' +
          '<div class="in-wrap"><input id="in-' + f.key + '" data-field="' + f.key + '" class="num" type="number" step="' + f.step + '" inputmode="decimal" autocomplete="off">' +
          '<span class="unit">' + esc(f.unit) + '</span></div>' +
          '<span class="pv" data-pvf="' + f.key + '"></span></div>';
      });
      html += '<div class="ind-rule">' + esc(ind.formula) + '</div></div>';
    });
    host.innerHTML = html;
  }

  function renderFormulaBody() {
    var host = $('#formulaBody');
    if (!host) return;
    var s = DATA.crisis.snapshot;
    var rows = DATA.crisis.indicators.map(function (i) {
      return '<p><b>' + esc(i.name) + '</b> (최대 ' + i.max + '점) — <code>' + esc(i.formula) + '</code></p>';
    }).join('');
    host.innerHTML =
      '<p>합계 = 5개 세부 점수의 합. 각 세부 점수는 선형식으로 계산한 뒤 반올림한 정수, 0~' + '200으로 제한 → 합계 0~1000.</p>' +
      rows +
      '<p><b>단계</b> — 0~249 <b>안정</b> · 250~499 <b>주의</b> · 500~749 <b>경고</b> · 750~1000 <b>위기</b></p>' +
      '<p><b>기준 스냅샷 검증</b> — ' + esc(s.label) + ' · ' + esc(s.source) + ': 10년물 ' + s.values.us10y + '%, DXY ' + s.values.dxy + ', 나스닥50일선 ' + s.values.ndx_dev + '%, 원/달러 ' + fmt(s.values.usdkrw, 2) + '원, S&amp;P500 낙폭 ' + s.values.spx_dd + '%, VIX ' + s.values.vix + ' → 금리·달러 130 · 나스닥50일선 117 · 원/달러 54 · S&amp;P500낙폭 53 · VIX 46 = <b>400/1000 (주의)</b>.</p>' +
      '<p><b>표기 규칙</b> — 입력값이 비어 있으면 해당 세부 점수는 ‘—’로 표시하고 합계에서 제외합니다. 반올림 후 합산하므로 세부 점수 합 = 총점입니다.</p>' +
      '<p><b>출처·갱신</b> — 페이지를 열면 같은 경로의 <code>./snapshot.json</code>(GitHub Actions가 매일 07:00 KST에 자동 갱신)을 확인해, 이전에 반영한 것보다 새 스냅샷이면 지표 6개를 자동으로 반영합니다(배지 ‘자동 갱신 MM-DD’). 매매 일지·전적·시드·켈리·직접 추가한 종목·3줄 필터·직접 수정한 가격은 건드리지 않습니다. 직접 입력하거나, snapshot.json 형식의 JSON을 불러오면 값과 기준 시각이 함께 바뀝니다. ‘원/달러 온라인 조회’는 Frankfurter(ECB 일일 기준환율)에서 원/달러 한 지표만 가져옵니다.</p>' +
      '<p><b>참고</b> — 이 점수는 규칙 기반 참고 지표이며 투자 조언이 아닙니다. 기존 대시보드의 3개월 추세 가점은 스냅샷에 변화값이 없어 v1에서는 레벨 기준으로 단순화했습니다(스냅샷 400점 재현 확인).</p>';
  }

  function renderCrisis(syncInputs) {
    var st = state.crisis;
    if (syncInputs) {
      DATA.crisis.fields.forEach(function (f) {
        var el = $('#in-' + f.key);
        if (!el) return;
        var v = st.values[f.key];
        el.value = (v === null || v === undefined || !isFinite(v)) ? '' : v;
      });
    }
    var res = crisisCompute(st.values);
    var stage = res.stage;

    var scoreEl = $('#crisisScore');
    scoreEl.textContent = res.total;
    scoreEl.style.color = stage.color;

    var sb = $('#crisisStage');
    sb.textContent = stage.label; sb.dataset.stage = stage.key;
    $('#crisisGuide').textContent = stage.guide;
    $('#crisisMeterMarker').style.left = (res.total / 1000 * 100) + '%';
    $('#crisisTotalChip').textContent = res.total + ' / 1000';

    // topbar chip
    $('#topCrisisScore').textContent = res.total;
    var tcs = $('#topCrisisStage');
    tcs.textContent = stage.label; tcs.dataset.stage = stage.key;

    // stage legend
    var legend = $('#stageLegend');
    if (legend) {
      legend.innerHTML = DATA.crisis.stages.map(function (s) {
        return '<div class="sl-item' + (s.key === stage.key ? ' on' : '') + '" data-stage="' + s.key + '" data-sl="' + s.key + '">' +
          '<span class="sl-label">' + s.label + '</span><span class="sl-range">' + s.min + '~' + s.max + '</span></div>';
      }).join('');
    }

    // field + group previews
    DATA.crisis.fields.forEach(function (f) {
      var el = $('[data-pvf="' + f.key + '"]');
      if (!el) return;
      var s = fieldScore(f.key, st.values);
      el.textContent = s === null ? '—' : Math.round(s) + '점';
      el.classList.toggle('dim', s === null);
    });
    res.subs.forEach(function (sub) {
      var el = $('[data-pv="' + sub.id + '"]');
      if (el) el.textContent = sub.score === null ? '—' : sub.score + '점';
    });

    // breakdown
    var host = $('#crisisBreakdown');
    host.innerHTML = res.subs.map(function (sub) {
      var score = sub.score;
      var w = score === null ? 0 : (score / sub.max * 100);
      var cls = score === null ? '' : (score >= 150 ? 's-crisis' : score >= 100 ? 's-warning' : score >= 50 ? 's-caution' : 's-calm');
      var val = score === null ? '—' : (score + '<small>/ ' + sub.max + '</small>');
      return '<div class="bd-row" data-sub="' + sub.id + '">' +
        '<div class="bd-name">' + esc(sub.name) + '<small>' + esc(sub.miss.length ? '입력값 없음' : '') + '</small></div>' +
        '<div class="bd-bar"><i class="' + cls + '" style="width:' + w.toFixed(1) + '%"></i></div>' +
        '<div class="bd-val num" data-sub-score="' + sub.id + '">' + val + '</div>' +
        '<div class="bd-formula">' + esc(sub.formula) + '</div>' +
        '</div>';
    }).join('');

    // warning for missing
    var warn = $('#crisisWarn');
    if (res.missing.length) {
      var labels = res.missing.map(function (k) {
        var f = DATA.crisis.fields.filter(function (x) { return x.key === k; })[0];
        return f ? f.label : k;
      });
      warn.hidden = false;
      warn.textContent = '입력되지 않은 지표: ' + labels.join(', ') + ' — 빈 값은 합계에서 빠져 점수가 실제보다 낮게 표시됩니다.';
    } else {
      warn.hidden = true;
      warn.textContent = '';
    }

    // meta
    var meta = $('#crisisMeta');
    if (st.customAt) meta.textContent = '스냅샷 ' + st.asOf + ' 기준 · 마지막 수정 ' + kst(st.customAt);
    else if (st.lastAutoSnapshot) meta.textContent = '자동 갱신 스냅샷: ' + st.asOf;
    else meta.textContent = '기준 스냅샷: ' + st.asOf + ' (수동 갱신 가능)';
    $('#crisisSourceLine').textContent = '출처: ' + st.source;

    var ab = $('#crisisAutoBadge');
    if (ab) {
      if (st.lastAutoSnapshot) {
        var staleN = (st.autoStale && st.autoStale.length) ? st.autoStale.length : 0;
        ab.hidden = false;
        ab.className = 'badge ' + (staleN ? 'badge-warn' : 'badge-auto');
        ab.textContent = '자동 갱신 ' + (mdOf(st.lastAutoSnapshot) || '—') + (staleN ? ' · 지연 ' + staleN : '');
        ab.title = 'snapshot.json 자동 갱신 · ' + st.asOf + (staleN ? ' · 이전값 유지: ' + st.autoStale.join(', ') : '');
      } else {
        ab.hidden = true;
        ab.textContent = '';
      }
    }

    var cl = $('#crisisCustomLine');
    if (st.krwFetch && isFinite(st.krwFetch.rate)) {
      cl.hidden = false;
      cl.textContent = '원/달러: Frankfurter(ECB 기준환율) ' + (st.krwFetch.date || '') + ' · ' + fmt(st.krwFetch.rate, 2) + '원 온라인 조회 (나머지 지표는 스냅샷·수동값 그대로)';
    } else {
      cl.hidden = true;
      cl.textContent = '';
    }
  }

  /* 메타(섹터·관찰전용·상장일·200일선 추세)만 스냅샷에서 반영 — 가격·고점·사용자 편집은 건드리지 않음.
   * 같은 as_of여도 항상 최신 메타로 맞춰서, 구버전에서 올라온 사용자도 200일선 pill을 바로 본다. */
  function applyWatchMetaSnapshot(json) {
    var wl = json && json.watchlist;
    if (!wl || typeof wl !== 'object') return 0;
    var n = 0;
    state.watchlist.forEach(function (item) {
      var e = wl[item.code];
      if (!e || typeof e !== 'object') return;
      var changed = false;
      if (typeof e.sector === 'string' && e.sector && item.sector !== e.sector) { item.sector = e.sector; changed = true; }
      if (e.watchOnly === true && !item.watchOnly) { item.watchOnly = true; changed = true; }
      if (typeof e.ipo_date === 'string' && e.ipo_date && item.ipoDate !== e.ipo_date) { item.ipoDate = e.ipo_date; changed = true; }
      if ('ma200' in e) { var v = parseNum(e.ma200); if (item.ma200 !== v) { item.ma200 = v; changed = true; } }
      if ('above200' in e) { var b = (typeof e.above200 === 'boolean') ? e.above200 : null; if (item.above200 !== b) { item.above200 = b; changed = true; } }
      if ('ma200_dev_pct' in e) { var d = parseNum(e.ma200_dev_pct); if (item.ma200Dev !== d) { item.ma200Dev = d; changed = true; } }
      if (changed) n++;
    });
    return n;
  }

  function applyWatchlistSnapshot(json, fallbackMd) {
    var wl = json && json.watchlist;
    if (!wl || typeof wl !== 'object') return 0;
    var asOfMd = mdOf(json && json.as_of) || fallbackMd || null;
    applyWatchMetaSnapshot(json);
    var n = 0;
    state.watchlist.forEach(function (item) {
      var e = wl[item.code];
      if (!e || typeof e !== 'object') return;
      if (item.editedAt) return; // keep manually edited price/high as-is
      var p = parseNum(e.price);
      var h = parseNum(e.high52 !== undefined ? e.high52 : e.peak);
      if ((p === null || p <= 0) && (h === null || h <= 0)) return;
      if (p !== null && p > 0) item.price = p;
      if (h !== null && h > 0) item.peak = h;
      var d = (typeof e.date === 'string' && e.date) ? e.date : null;
      item.priceAsOf = d || (typeof json.as_of === 'string' ? json.as_of : null);
      item.priceSource = (typeof json.source === 'string' && json.source ? json.source : '자동 스냅샷') + (e.stale ? ' · 이전값 유지' : '');
      item.autoAsOf = mdOf(d) || asOfMd;
      n++;
    });
    return n;
  }

  function staleFieldsOf(json) {
    if (Array.isArray(json.stale_fields)) return json.stale_fields.filter(function (k) { return typeof k === 'string'; });
    var fs = json.field_status;
    if (fs && typeof fs === 'object') return Object.keys(fs).filter(function (k) { return fs[k] !== 'live'; });
    return [];
  }

  /* ─────────────────────────── AI data from snapshot.json ─────────────────────────── */
  function applyAiFromSnapshot(json) {
    if (!json || typeof json !== 'object') return false;
    var bt = json.ai_backtest, nw = json.ai_news;
    var hasBt = bt && typeof bt === 'object' && Object.keys(bt).length > 0;
    var hasNw = nw && typeof nw === 'object' && Object.keys(nw).length > 0;
    if (!hasBt && !hasNw) return false;
    state.ai = {
      asOf: typeof json.as_of === 'string' ? json.as_of : null,
      meta: (json.ai_meta && typeof json.ai_meta === 'object') ? json.ai_meta : null,
      model: (json.ai_backtest_model && typeof json.ai_backtest_model === 'object') ? json.ai_backtest_model : null,
      backtest: hasBt ? bt : {},
      news: hasNw ? nw : {},
      spcxLog: (json.spcx_log && typeof json.spcx_log === 'object') ? json.spcx_log : null
    };
    return true;
  }
  function aiBtOf(code) { return (state.ai && state.ai.backtest && state.ai.backtest[code]) || null; }
  function aiNewsOf(code) { return (state.ai && state.ai.news && state.ai.news[code]) || null; }

  function applySnapshotJson(json, originLabel) {
    if (!json || typeof json !== 'object' || !json.values || typeof json.values !== 'object') {
      throw new Error('values 객체가 없어요');
    }
    var n = 0;
    DATA.crisis.fields.forEach(function (f) {
      if (f.key in json.values) {
        var v = parseNum(json.values[f.key]);
        if (v !== null) { state.crisis.values[f.key] = v; n++; }
      }
    });
    if (n === 0) throw new Error('불러올 수 있는 지표 값이 없어요');
    var full = DATA.crisis.fields.every(function (f) { return f.key in json.values && parseNum(json.values[f.key]) !== null; });
    if (full) {
      state.crisis.asOf = asOfLabel(typeof json.as_of === 'string' ? json.as_of : (typeof json.label === 'string' ? json.label : '가져온 스냅샷'));
      state.crisis.source = typeof json.source === 'string' ? json.source : (originLabel + '에서 가져옴');
      if (typeof json.as_of === 'string' && json.as_of) state.crisis.lastAutoSnapshot = json.as_of;
      state.crisis.autoStale = staleFieldsOf(json);
    }
    var wn = applyWatchlistSnapshot(json, null);
    applyAiFromSnapshot(json);
    state.crisis.customAt = nowISO();
    state.crisis.krwFetch = null;
    saveNow(); renderCrisis(true); renderWatchlist(); syncCalcInputs(); renderCalc();
    return { count: n, full: full, watch: wn };
  }

  /* Auto-load ./snapshot.json (cache-busted) on page open.
   * Only applies when snapshot.as_of is NEWER than the last applied auto snapshot
   * (or on first load without manual crisis edits). Never touches journal,
   * trackRecord, seed, kelly, user-added tickers, event types or 3-line filters. */
  function tryAutoApplySnapshot(json) {
    if (!json || typeof json !== 'object' || !json.values || typeof json.values !== 'object') return false;
    var asOf = typeof json.as_of === 'string' ? json.as_of : '';
    var ts = parseAsOfTs(asOf);
    if (ts === null) return false;
    var prevTs = parseAsOfTs(state.crisis.lastAutoSnapshot || '');
    if (prevTs !== null) {
      if (!(ts > prevTs)) return false;
    } else if (state.crisis.customAt) {
      return false;
    }
    var n = 0;
    DATA.crisis.fields.forEach(function (f) {
      if (f.key in json.values) {
        var v = parseNum(json.values[f.key]);
        if (v !== null) { state.crisis.values[f.key] = v; n++; }
      }
    });
    if (n === 0) return false;
    state.crisis.asOf = asOfLabel(asOf);
    state.crisis.source = (typeof json.source === 'string' && json.source) ? json.source : 'snapshot.json 자동 갱신';
    state.crisis.customAt = null;
    state.crisis.krwFetch = null;
    state.crisis.lastAutoSnapshot = asOf;
    state.crisis.autoStale = staleFieldsOf(json);
    applyWatchlistSnapshot(json, mdOf(asOf));
    applyAiFromSnapshot(json);
    saveNow();
    renderCrisis(true);
    renderWatchlist();
    syncCalcInputs();
    renderCalc();
    return true;
  }

  function autoLoadSnapshot() {
    if (typeof fetch !== 'function') return;
    fetch('./snapshot.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        if (tryAutoApplySnapshot(j)) { showToast('최신 스냅샷 자동 반영 · ' + state.crisis.asOf); return; }
        // 같은 스냅샷이어도 메타(섹터·200일선·SPCX 로그)는 보정 — 마이그레이션 직후 사용자도 바로 최신 메타를 본다
        var metaN = applyWatchMetaSnapshot(j);
        var metaChanged = metaN > 0;
        if (j && j.spcx_log && typeof j.spcx_log === 'object' && state.ai) {
          if (JSON.stringify(state.ai.spcxLog || null) !== JSON.stringify(j.spcx_log)) { state.ai.spcxLog = j.spcx_log; metaChanged = true; }
        }
        if ((!state.ai || !state.ai.asOf) && applyAiFromSnapshot(j)) metaChanged = true;
        if (metaChanged) { saveNow(); renderWatchlist(); renderAiFocus(); }
      })
      .catch(function (err) {
        if (window.console && console.warn) console.warn('snapshot.json 자동 확인 실패:', err && err.message ? err.message : err);
      });
  }

  function handleSnapshotFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var r = applySnapshotJson(JSON.parse(String(reader.result)), file.name);
        showToast('스냅샷 ' + r.count + '개 지표를 불러왔어요' + (r.full ? ' · ' + state.crisis.asOf : ' (부분 반영)'));
      } catch (err) {
        showToast('스냅샷 JSON 실패: ' + err.message, 'err');
      }
    };
    reader.onerror = function () { showToast('파일을 읽지 못했어요', 'err'); };
    reader.readAsText(file);
  }

  function restoreSnapshot() {
    var snap = DATA.crisis.snapshot;
    state.crisis.values = Object.assign({}, snap.values);
    state.crisis.asOf = snap.as_of;
    state.crisis.source = snap.source;
    state.crisis.customAt = nowISO();
    state.crisis.krwFetch = null;
    saveNow(); renderCrisis(true); renderCalc();
    showToast('기준 스냅샷(2026-12-04 · 400/1000 주의)으로 되돌렸어요');
  }

  function fetchKrwOnline() {
    var btn = $('#btnFetchKrw');
    var old = btn.textContent;
    btn.disabled = true; btn.textContent = '조회 중…';
    fetch('https://api.frankfurter.dev/v1/latest?base=USD&symbols=KRW', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        var rate = j && j.rates && Number(j.rates.KRW);
        if (!rate || !isFinite(rate)) throw new Error('KRW 값 없음');
        state.crisis.values.usdkrw = rate;
        state.crisis.krwFetch = { date: j.date || '', rate: rate, at: nowISO() };
        state.crisis.customAt = nowISO();
        saveNow(); renderCrisis(true); renderCalc();
        showToast('원/달러 ' + fmt(rate, 2) + '원 (' + (j.date || '') + ' · ECB 기준환율) 반영');
      })
      .catch(function (err) {
        showToast('원/달러 온라인 조회 실패 (' + err.message + ') — 값을 직접 입력하세요', 'err');
      })
      .then(function () { btn.disabled = false; btn.textContent = old; });
  }

  /* ─────────────────────────── MODULE 1 · watchlist ─────────────────────────── */
  var EVENT_TYPES = [
    { key: 'temporary', label: '일시적' },
    { key: 'review', label: '검토중' },
    { key: 'structural', label: '구조적 훼손' }
  ];

  function findWatch(code) {
    for (var i = 0; i < state.watchlist.length; i++) if (state.watchlist[i].code === code) return state.watchlist[i];
    return null;
  }
  function drawdownOf(item) {
    if (item.price === null || item.peak === null || item.price <= 0 || item.peak <= 0) return null;
    return (item.price / item.peak - 1) * 100;
  }
  function depthOf(dd) {
    if (dd === null) return { cls: '', label: '구간 —' };
    if (dd > -15) return { cls: '', label: '고점 근접' };
    if (dd > -25) return { cls: 'd1', label: '1차 구간' };
    if (dd > -35) return { cls: 'd2', label: '2차 구간' };
    return { cls: 'd3', label: '3차 구간' };
  }
  function filterPass(item) { return item.filters.filter(Boolean).length; }
  function signalOf(item) {
    // 관찰 전용(SPCX) — 매수 신호(GO·진입 후보 등)를 절대 내지 않음
    if (item.watchOnly) return { key: 'watchonly', cls: 'watchonly', sigCls: 'sig-watchonly', label: '관찰 전용 · 데이터 수집 (매수 신호 제외)' };
    var dd = drawdownOf(item);
    var pass = filterPass(item);
    if (dd === null) return { key: 'blank', cls: 'blank', sigCls: 'sig-blank', label: '가격 입력 전' };
    if (item.eventType === 'structural') return { key: 'avoid', cls: 'avoid', sigCls: 'sig-avoid', label: 'PASS · 구조적 훼손' };
    if (pass === 3 && item.eventType === 'temporary') return { key: 'go', cls: 'go', sigCls: 'sig-go', label: 'GO · 진입 후보' };
    if (pass === 3) return { key: 'watch3', cls: 'watch3', sigCls: 'sig-watch3', label: '3/3 통과 · 악재 유형 확인' };
    if (item.eventType === 'temporary' && pass === 2) return { key: 'near', cls: 'near', sigCls: 'sig-near', label: '대기 · 2/3 확인 필요' };
    return { key: 'watch', cls: 'watch', sigCls: 'sig-watch', label: '관찰 · ' + pass + '/3' };
  }

  var NEWS_LABEL = {
    temporary: { ko: '일시적 이벤트', cls: 'ok' },
    review: { ko: '검토 필요', cls: 'warn' },
    structural: { ko: '구조적 훼손 의심', cls: 'bad' }
  };
  function newsLabelOf(label) { return NEWS_LABEL[label] || NEWS_LABEL.review; }
  function fmtSignedPct(n, d) {
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    if (d === undefined) d = 1;
    return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(d) + '%';
  }
  function focusCode() {
    var best = null, bestDd = null;
    state.watchlist.forEach(function (w) {
      if (w.watchOnly) return; // 관찰 전용(SPCX)은 AI 신호·최대 낙폭 주목에서 제외
      var dd = drawdownOf(w);
      if (dd === null) return;
      if (bestDd === null || dd < bestDd) { bestDd = dd; best = w.code; }
    });
    return best;
  }
  function ddMeterPct(dd) {
    if (dd === null) return 0;
    return clamp((-dd) / 40 * 100, 0, 100);
  }

  function spcxLogInfo() {
    var log = state.ai && state.ai.spcxLog;
    return (log && typeof log === 'object') ? log : null;
  }

  function aiBacktestStripHTML(item) {
    if (item.watchOnly) {
      var log = spcxLogInfo();
      var days = log && log.days ? log.days : null;
      var first = log && log.first_date ? log.first_date : null;
      var last = log && log.last_date ? log.last_date : null;
      var yrs = (log && log.target_years) || 5;
      var span = first ? ' (' + esc(first) + (last && last !== first ? ' → ' + esc(last) : '') + ')' : '';
      return '<div class="ai-strip watch-strip" data-ai="watch">' +
        '<span class="aip-label">관찰 전용</span>' +
        '<span class="aipill aip-watch">관찰 · 데이터 수집' + (days ? ' <b class="num">D+' + days + '</b>' : '') + '</span>' +
        '<span class="aipill muted" title="snapshot.json spcx_log — 매일 1행씩 누적(같은 날짜는 덮어씀)">일별 로그 <b class="num">' + (days || 0) + '일</b>' + span + ' · ' + yrs + '년 목표</span>' +
        '<span class="aipill muted">5Y 백테스트 · EV 계산 제외</span>' +
        '</div>';
    }
    var bt = aiBtOf(item.code);
    if (!bt) {
      return '<div class="ai-strip empty-strip"><span class="aip-label">AI 백테스트</span>' +
        '<span class="aipill muted">데이터 없음 — snapshot.json 갱신 대기</span></div>';
    }
    var shrunk = parseNum(bt.win_rate_shrunk);
    var raw = parseNum(bt.win_rate);
    var n = parseNum(bt.n_events);
    var tier = parseNum(bt.default_threshold_pct);
    var pills = '<span class="aipill aip-tag">5Y 실측</span>' +
      '<span class="aipill aip-win" title="실측 ' + (raw === null ? '표본 없음' : fmt(raw, 1) + '%') + ' · Laplace 보정 (wins+1)/(n+2)">보정 승률 <b class="num">' + (shrunk === null ? '—' : fmt(shrunk, 1) + '%') + '</b> <em class="num">(n=' + (n === null ? '—' : n) + ')</em></span>' +
      '<span class="aipill" title="' + esc(bt.sample_note || '') + '">평균 <b class="num">' + fmtSignedPct(parseNum(bt.avg_return_pct), 1) + '</b></span>' +
      '<span class="aipill muted" title="' + esc(bt.rule || '') + '">' + (tier !== null ? '진입 ' + tier + '%' : '−15%') + '</span>' +
      (bt.low_sample ? '<span class="aipill aip-low" title="n < 3 — 통계적 신뢰도 낮음">표본 적음</span>' : '');
    return '<div class="ai-strip" data-ai="bt">' +
      '<span class="aip-label">AI 백테스트</span>' + pills +
      '<button type="button" class="btn btn-sm btn-kelly" data-act="kelly" title="이 보정 승률을 켈리 계산기의 예상 승률 p에 넣습니다">이 승률로 켈리 적용</button>' +
      '</div>';
  }

  function aiNewsDetailsHTML(item, openDefault) {
    var nw = aiNewsOf(item.code);
    if (!nw) return '';
    var lbl = newsLabelOf(nw.label);
    var heads = Array.isArray(nw.headlines) ? nw.headlines.filter(function (h) { return h && h.title; }).slice(0, 3) : [];
    var lines = nw.lines || {};
    var lineRows = [
      ['① 사업 지속', lines.business_intact],
      ['② 원인 일시성', lines.cause_temporary],
      ['③ 재무 체력', lines.balance_sheet_ok]
    ].filter(function (x) { return x[1]; }).map(function (x) {
      return '<li><b>' + esc(x[0]) + '</b><span>' + esc(x[1]) + '</span></li>';
    }).join('');
    var links = heads.map(function (h) {
      var tag = h.tag && h.tag !== 'neutral' ? ' <em class="nl-tag ' + esc(h.tag) + '">' + esc((NEWS_LABEL[h.tag] || {}).ko || h.tag) + '</em>' : '';
      var href = /^https?:\/\//i.test(h.url || '') ? h.url : '';
      var title = esc(h.title);
      return '<li>' + (href
        ? '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + title + '</a>'
        : '<span>' + title + '</span>') +
        '<span class="nl-meta">' + esc(h.publisher || '—') + (h.date ? ' · ' + esc(String(h.date).slice(5)) : '') + '</span>' + tag + '</li>';
    }).join('');
    var modeLabel = nw.ai_mode === 'gemini' ? 'Gemini LLM 정제' : '규칙 기반 분류';
    var bt = aiBtOf(item.code);
    var modelLine = '';
    if (bt && bt.prob_est !== null && bt.prob_est !== undefined && state.ai.model) {
      modelLine = '<div class="wn-model">보조 확률 모델(풀링 로지스틱 · 표본 ' + esc(String(state.ai.model.n_samples || '—')) + '건 · 참고용): 현재 낙폭에서 승리 확률 <b class="num">' + fmt(parseNum(bt.prob_est), 1) + '%</b></div>';
    }
    return '<details class="wnews"' + (openDefault ? ' open' : '') + ' data-news="' + esc(item.code) + '">' +
      '<summary><span class="wn-sum">AI 뉴스 · 3줄 필터 초안</span>' +
        '<span class="news-badge nb-' + lbl.cls + '">예비: ' + esc(lbl.ko) + '</span>' +
        '<span class="wn-conf">신뢰도 ' + (nw.confidence === 'medium' ? '중간' : '낮음') + '</span></summary>' +
      '<div class="wnews-body">' +
        '<div class="prelim-tag">기사 기반 예비 추정 · 사람의 판정이 아닙니다</div>' +
        '<p class="wn-line">' + esc(nw.summary || '') + '</p>' +
        (lineRows ? '<ul class="wn-lines">' + lineRows + '</ul>' : '') +
        (links ? '<ul class="news-links">' + links + '</ul>' : '') +
        modelLine +
        '<div class="wn-foot">' + esc(modeLabel) + ' · 최근 기사 ' + esc(String((nw.headlines || []).length)) + '건 중 ' + heads.length + '건 표시' +
          (nw.as_of ? ' · ' + esc(mdOf(nw.as_of) || '') : '') + '</div>' +
      '</div>' +
    '</details>';
  }

  /* ─────────────────────────── watchlist accordion + quick filter ─────────────────────────── */
  function isMobileView() {
    try { return window.matchMedia('(max-width: 768px)').matches; }
    catch (e) { return (window.innerWidth || 0) <= 768; }
  }
  function watchEvOf(item) {
    var bt = aiBtOf(item.code);
    if (!bt) return null;
    return parseNum(bt.ev_pct);
  }
  function isWatchOpen(code) {
    if (Object.prototype.hasOwnProperty.call(watchUI.open, code)) return !!watchUI.open[code];
    if (isMobileView()) return false;
    return code === focusCode();
  }
  function matchesWatchFilter(item, f) {
    if (f === 'ev') {
      if (item.watchOnly) return false; // SPCX 관찰 전용 — 유리(EV+) 추천에서 제외
      var ev = watchEvOf(item); return ev !== null && ev > 0;
    }
    if (f === 'dip') { var dd = drawdownOf(item); return dd !== null && dd <= -15; }
    return true;
  }
  function matchesSectorFilter(item, s) {
    if (!s || s === 'all') return true;
    if (s === 'watch') return !!item.watchOnly;
    return item.sector === s;
  }
  function matchesTrendFilter(item, t) {
    if (!t || t === 'all') return true;
    if (t === 'above') return item.above200 === true;
    if (t === 'below') return item.above200 === false;
    return true;
  }
  function matchesAllWatchFilters(item) {
    return matchesSectorFilter(item, watchUI.sector) && matchesTrendFilter(item, watchUI.trend) && matchesWatchFilter(item, watchUI.filter);
  }
  function sectorLabel(id) {
    if (id === 'watch') return '관찰';
    for (var i = 0; i < DATA.sectors.length; i++) if (DATA.sectors[i].id === id) return DATA.sectors[i].label;
    return id;
  }
  function watchFilterCounts() {
    // 신호 칩 카운트 = 현재 섹터·추세 필터 안에서
    var c = { all: 0, ev: 0, dip: 0 };
    state.watchlist.forEach(function (w) {
      if (!matchesSectorFilter(w, watchUI.sector) || !matchesTrendFilter(w, watchUI.trend)) return;
      c.all++;
      if (matchesWatchFilter(w, 'ev')) c.ev++;
      if (matchesWatchFilter(w, 'dip')) c.dip++;
    });
    return c;
  }
  function sectorFilterCounts() {
    var c = { all: state.watchlist.length, watch: 0 };
    DATA.sectors.forEach(function (s) { c[s.id] = 0; });
    state.watchlist.forEach(function (w) {
      if (w.watchOnly) c.watch++;
      if (w.sector && c[w.sector] !== undefined) c[w.sector]++;
    });
    return c;
  }
  function trendFilterCounts() {
    // 200일선 추세 카운트 = 현재 섹터·신호 필터 안에서
    var c = { above: 0, below: 0, none: 0 };
    state.watchlist.forEach(function (w) {
      if (!matchesSectorFilter(w, watchUI.sector) || !matchesWatchFilter(w, watchUI.filter)) return;
      if (w.above200 === true) c.above++;
      else if (w.above200 === false) c.below++;
      else c.none++;
    });
    return c;
  }
  function resetWatchUI() { watchUI.sector = 'all'; watchUI.filter = 'all'; watchUI.trend = 'all'; watchUI.open = {}; }

  function trendPillHTML(item) {
    if (item.above200 === true || item.above200 === false) {
      var up = item.above200 === true;
      var dev = item.ma200Dev !== null ? fmtSignedPct(item.ma200Dev, 1) : '—';
      var title = '200일선 대비 ' + dev + (item.ma200 !== null ? ' · 200일선 ' + fmt(item.ma200, 2) : '');
      return '<span class="sum-pill ma ' + (up ? 'up' : 'down') + '" data-out="ma" title="' + esc(title) + '">200일 ' + (up ? '위' : '아래') + '</span>';
    }
    return '<span class="sum-pill ma none" data-out="ma" title="200거래일 미만 — 200일선 미형성">200일 —</span>';
  }

  function maDetailHTML(item) {
    if (item.above200 === true || item.above200 === false) {
      var up = item.above200 === true;
      return '<span class="ma-note ' + (up ? 'up' : 'down') + '" data-out="manote">200일선 ' + (item.ma200 !== null ? fmt(item.ma200, 2) : '—') +
        ' · 현재가 괴리 ' + (item.ma200Dev !== null ? fmtSignedPct(item.ma200Dev, 1) : '—') + ' → <b>' + (up ? '200일 위' : '200일 아래') + '</b></span>';
    }
    return '<span class="ma-note none" data-out="manote">200일선 미형성 — 상장 후 거래일 200일 미만이라 200일 추세는 계산하지 않습니다</span>';
  }

  function watchSummaryAiHTML(item) {
    if (item.watchOnly) {
      var log = spcxLogInfo();
      var d = (log && log.days) ? 'D+' + log.days : 'D+1';
      return '<span class="sum-pill watch" data-out="watchbadge">관찰 · 데이터 수집</span><span class="sum-pill watch-day num" data-out="watchday">' + esc(d) + '</span>';
    }
    var bt = aiBtOf(item.code);
    var shrunk = bt ? parseNum(bt.win_rate_shrunk) : null;
    var ev = bt ? parseNum(bt.ev_pct) : null;
    var n = bt ? bt.n_events : null;
    var winTitle = 'Laplace 보정 5Y 승률' + (n !== null && n !== undefined ? ' (n=' + n + ')' : '');
    var win = '<span class="sum-pill win' + (shrunk === null ? ' muted' : '') + '" title="' + esc(winTitle) + '">보정 <b class="num">' + (shrunk === null ? '—' : fmt(shrunk, 1) + '%') + '</b></span>';
    var evCls = ev === null ? ' muted' : (ev > 0 ? ' good' : (ev < 0 ? ' bad' : ''));
    var evHtml = '<span class="sum-pill ev' + evCls + '" title="5Y 백테스트 기댓값 (EV)">EV <b class="num">' + (ev === null ? '—' : fmtSignedPct(ev, 1)) + '</b></span>';
    return trendPillHTML(item) + win + evHtml;
  }

  function watchCardHTML(item) {
    var sg = signalOf(item);
    var dd = drawdownOf(item);
    var cur = item.currency;
    var dp = depthOf(dd);
    var isFocus = focusCode() === item.code && dd !== null;
    var isOpen = isWatchOpen(item.code);
    var hidden = !matchesAllWatchFilters(item);
    var bodyId = 'wbody-' + item.code;
    var badge = item.editedAt
      ? '<span class="badge badge-ref edited" data-out="ref">수동 입력</span>'
      : (item.autoAsOf
        ? '<span class="badge badge-auto" data-out="ref" title="' + esc(item.priceSource || '') + '">자동 갱신 ' + esc(item.autoAsOf) + '</span>'
        : '<span class="badge badge-ref" data-out="ref" title="' + esc(item.priceSource || '') + '">참고 ' + esc((item.priceAsOf || '').slice(5) || '—') + '</span>');
    var sectorTag = item.sector ? '<span class="badge badge-line sector-tag">' + esc(sectorLabel(item.sector)) + '</span>' : '';
    var watchBadge = item.watchOnly ? '<span class="badge badge-watch" data-out="watchbadge">관찰 · 데이터 수집</span>' : '';
    var seg = EVENT_TYPES.map(function (t) {
      return '<button type="button" data-act="type" data-v="' + t.key + '" class="' + (item.eventType === t.key ? 'on' : '') + '">' + t.label + '</button>';
    }).join('');
    var ddCls = 'dd-num num' + (dp.cls ? ' ' + dp.cls : '') + (dd !== null && dd <= -15 ? ' deep' : '');
    var entryHTML = item.watchOnly
      ? ('<div class="wo-note"><b>관찰 전용 종목</b> — 매수 신호(3줄 필터·유리 EV+ 필터·켈리)에서 제외됩니다. 매일 종가·52주 고점·낙폭·헤드라인을 <code>snapshot.json → spcx_log</code>에 1행씩 누적해 5년 데이터셋을 만듭니다(같은 날짜는 덮어씀).</div>')
      : ('<div class="field"><span>악재 유형</span><div class="seg" role="group" aria-label="' + esc(item.code) + ' 악재 유형">' + seg + '</div></div>' +
        '<div class="filters"><span class="flabel">3줄 진입 필터 · 체크 = 통과</span>' +
          '<label class="chk"><input type="checkbox" data-f="f0"' + (item.filters[0] ? ' checked' : '') + '><span>① 1년 뒤에도 문제인가? <em>(아니오면 체크)</em></span></label>' +
          '<label class="chk"><input type="checkbox" data-f="f1"' + (item.filters[1] ? ' checked' : '') + '><span>② 영업이익률·현금흐름 생존?</span></label>' +
          '<label class="chk"><input type="checkbox" data-f="f2"' + (item.filters[2] ? ' checked' : '') + '><span>③ 핵심 해자 유지?</span></label>' +
        '</div>');
    var footHTML = item.watchOnly
      ? ('<div class="wcard-foot"><span class="signal ' + sg.cls + '" data-out="signal">' + esc(sg.label) + '</span></div>')
      : ('<div class="wcard-foot"><span class="signal ' + sg.cls + '" data-out="signal">' + esc(sg.label) + '</span>' +
          '<button type="button" class="btn btn-sm" data-act="calc">계산기로 →</button></div>');
    return '<article class="wcard ' + sg.sigCls + (isFocus ? ' is-focus' : '') + (isOpen ? ' is-open' : '') + '" data-code="' + esc(item.code) + '" data-sector="' + esc(item.sector || '') + '" data-open="' + (isOpen ? 'true' : 'false') + '"' + (hidden ? ' hidden' : '') + '>' +
      '<div class="wsum-row">' +
        '<button type="button" class="wsum" data-act="toggle" aria-expanded="' + (isOpen ? 'true' : 'false') + '" aria-controls="' + esc(bodyId) + '" aria-label="' + esc(item.code + ' ' + item.name) + ' 상세 ' + (isOpen ? '접기' : '펼치기') + '">' +
          '<span class="wsum-id"><span class="wcode num">' + esc(item.code) + '</span><span class="wname">' + esc(item.name) + '</span>' +
            (item.market ? '<span class="wmeta">' + esc(item.market) + '</span>' : '') + '</span>' +
          '<span class="wsum-dd"><span class="' + ddCls + '" data-out="dd">' + (dd === null ? '—' : pct(dd)) + '</span>' +
            '<span class="depth-tag ' + dp.cls + '" data-out="depth">' + dp.label + '</span></span>' +
          '<span class="wsum-ai">' + watchSummaryAiHTML(item) + '</span>' +
          '<span class="wsum-chev" aria-hidden="true">' + (isOpen ? '▴' : '▾') + '</span>' +
        '</button>' +
        '<button type="button" class="icon-btn wdel" data-act="del" aria-label="' + esc(item.code) + ' 삭제">✕</button>' +
      '</div>' +
      '<div class="wbody" id="' + esc(bodyId) + '">' +
        '<div class="wbody-meta">' + sectorTag + watchBadge + badge + (isFocus ? '<span class="focus-flag">최대 낙폭</span>' : '') + '</div>' +
        '<div class="wbody-ma">' + trendPillHTML(item) + maDetailHTML(item) + '</div>' +
        '<div class="wcard-mid">' +
          '<div class="dd-meter" aria-hidden="true"><i class="dm-fill ' + dp.cls + '" data-out="ddbar" style="width:' + ddMeterPct(dd).toFixed(1) + '%"></i>' +
            '<span class="dm-t" style="left:37.5%"></span><span class="dm-t" style="left:62.5%"></span><span class="dm-t" style="left:87.5%"></span></div>' +
        '</div>' +
        aiBacktestStripHTML(item) +
        aiNewsDetailsHTML(item, isFocus) +
        '<div class="wcard-prices">' +
          '<label class="field"><span>현재가 <em>' + cur + '</em></span><input class="num" type="number" step="any" inputmode="decimal" data-f="price" value="' + (item.price === null ? '' : item.price) + '" placeholder="—" aria-label="' + esc(item.code) + ' 현재가"></label>' +
          '<label class="field"><span>고점가 <em>' + cur + '</em></span><input class="num" type="number" step="any" inputmode="decimal" data-f="peak" value="' + (item.peak === null ? '' : item.peak) + '" placeholder="—" aria-label="' + esc(item.code) + ' 고점가"></label>' +
        '</div>' +
        entryHTML +
        footHTML +
      '</div>' +
    '</article>';
  }

  function buildSectorChips() {
    var host = $('#sectorChips');
    if (!host || host.dataset.built) return;
    var html = '<button type="button" class="wchip on" data-sf="all" aria-pressed="true">전체 <b class="num" data-sc="all">0</b></button>';
    DATA.sectors.forEach(function (sc) {
      html += '<button type="button" class="wchip" data-sf="' + esc(sc.id) + '" aria-pressed="false">' + esc(sc.label) + ' <b class="num" data-sc="' + esc(sc.id) + '">0</b></button>';
    });
    html += '<button type="button" class="wchip wchip-watch" data-sf="watch" aria-pressed="false">관찰 <b class="num" data-sc="watch">0</b></button>';
    host.innerHTML = html;
    host.dataset.built = '1';
  }

  function visibleWatchCards() {
    return $$('#watchGrid .wcard').filter(function (c) { return !c.hidden; });
  }
  function syncExpandAllBtn() {
    var btn = $('#watchExpandAll');
    if (!btn) return;
    var cards = visibleWatchCards();
    var allOpen = cards.length > 0 && cards.every(function (c) { return c.classList.contains('is-open'); });
    btn.textContent = allOpen ? '전체 접기' : '전체 펼치기';
    btn.setAttribute('aria-pressed', allOpen ? 'true' : 'false');
    btn.disabled = cards.length === 0;
  }
  function updateFilterChips() {
    var c = watchFilterCounts();
    $$('#watchChips [data-wf]').forEach(function (b) {
      var on = watchUI.filter === b.dataset.wf;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      var n = $('[data-wc]', b);
      if (n) n.textContent = String(c[b.dataset.wf] || 0);
    });
    var sc = sectorFilterCounts();
    $$('#sectorChips [data-sf]').forEach(function (b) {
      var on = watchUI.sector === b.dataset.sf;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      var n = $('[data-sc]', b);
      if (n) n.textContent = String(sc[b.dataset.sf] || 0);
    });
    var tc = trendFilterCounts();
    $$('#trendChips [data-tw]').forEach(function (b) {
      var on = watchUI.trend === b.dataset.tw;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      var n = $('[data-tc]', b);
      if (n) n.textContent = String(tc[b.dataset.tw] || 0);
    });
  }
  function applyWatchFilter() {
    var grid = $('#watchGrid');
    if (!grid) return;
    var shown = 0;
    $$('.wcard', grid).forEach(function (card) {
      var item = findWatch(card.dataset.code);
      var hide = !item || !matchesAllWatchFilters(item);
      card.hidden = hide;
      if (!hide) shown++;
    });
    updateFilterChips();
    var empty = $('#watchFilterEmpty');
    if (empty) {
      var noMatch = state.watchlist.length > 0 && shown === 0;
      empty.hidden = !noMatch;
      if (noMatch) {
        var parts = [];
        if (watchUI.sector !== 'all') parts.push(sectorLabel(watchUI.sector));
        if (watchUI.filter !== 'all') parts.push(watchUI.filter === 'ev' ? '유리 (EV+)' : (watchUI.filter === 'dip' ? '급락 (−15%↓)' : '전체'));
        if (watchUI.trend !== 'all') parts.push(watchUI.trend === 'above' ? '200일 위' : '200일 아래');
        var t = $('#watchFilterEmptyText');
        if (t) t.textContent = '「' + (parts.length ? parts.join(' · ') : '전체') + '」 조건에 맞는 종목이 ' + state.watchlist.length + '개 중 없습니다.';
      }
    }
    syncExpandAllBtn();
  }
  function setCardOpen(card, open) {
    if (!card) return;
    var code = card.dataset.code;
    open = !!open;
    watchUI.open[code] = open;
    card.classList.toggle('is-open', open);
    card.dataset.open = open ? 'true' : 'false';
    var sum = $('.wsum', card);
    if (sum) {
      var item = findWatch(code);
      sum.setAttribute('aria-expanded', open ? 'true' : 'false');
      sum.setAttribute('aria-label', code + (item ? ' ' + item.name : '') + ' 상세 ' + (open ? '접기' : '펼치기'));
    }
    var chev = $('.wsum-chev', card);
    if (chev) chev.textContent = open ? '▴' : '▾';
    syncExpandAllBtn();
  }

  function renderWatchlist() {
    var grid = $('#watchGrid');
    buildSectorChips();
    grid.innerHTML = state.watchlist.map(watchCardHTML).join('');
    $('#watchEmpty').hidden = state.watchlist.length > 0;
    applyWatchFilter();
    renderAiFocus();
  }

  function updateWatchOutputs(cardEl) {
    var item = findWatch(cardEl.dataset.code);
    if (!item) return;
    var dd = drawdownOf(item);
    var sg = signalOf(item);
    cardEl.className = 'wcard ' + sg.sigCls + (cardEl.classList.contains('is-focus') ? ' is-focus' : '') + (cardEl.classList.contains('is-open') ? ' is-open' : '');

    var dp = depthOf(dd);
    var ddEl = $('[data-out="dd"]', cardEl);
    ddEl.textContent = dd === null ? '—' : pct(dd);
    ddEl.className = 'dd-num num' + (dp.cls ? ' ' + dp.cls : '') + (dd !== null && dd <= -15 ? ' deep' : '');

    var dpEl = $('[data-out="depth"]', cardEl);
    dpEl.textContent = dp.label;
    dpEl.className = 'depth-tag ' + dp.cls;

    var barEl = $('[data-out="ddbar"]', cardEl);
    if (barEl) {
      barEl.style.width = ddMeterPct(dd).toFixed(1) + '%';
      barEl.className = 'dm-fill ' + dp.cls;
    }

    var sigEl = $('[data-out="signal"]', cardEl);
    sigEl.textContent = sg.label;
    sigEl.className = 'signal ' + sg.cls;

    var refEl = $('[data-out="ref"]', cardEl);
    if (item.editedAt) { refEl.textContent = '수동 입력'; refEl.className = 'badge badge-ref edited'; refEl.title = ''; }
    else if (item.autoAsOf) { refEl.textContent = '자동 갱신 ' + item.autoAsOf; refEl.className = 'badge badge-auto'; refEl.title = item.priceSource || ''; }
    else { refEl.textContent = '참고 ' + ((item.priceAsOf || '').slice(5) || '—'); refEl.className = 'badge badge-ref'; refEl.title = item.priceSource || ''; }

    updateFilterChips();
    renderAiFocus();
  }

  /* ─────────────────────────── 오늘의 AI 신호 strip ─────────────────────────── */
  function aiNewsModeLabel() {
    var meta = state.ai && state.ai.meta;
    return (meta && meta.news_mode === 'gemini') ? 'Gemini LLM' : '규칙 기반';
  }

  function renderAiFocus() {
    var box = $('#aiFocus');
    if (!box) return;
    var badges = $('#aiEngineBadges');
    if (badges) {
      var mode = aiNewsModeLabel();
      badges.innerHTML =
        '<span class="af-badge num">백테스트 5Y</span>' +
        '<span class="af-badge' + (mode === 'Gemini LLM' ? ' af-llm' : '') + '">뉴스 판독: ' + esc(mode) + '</span>' +
        '<span class="af-badge num">매일 07:00 KST</span>';
    }
    var tickerEl = $('#aiFocusTicker'), ddEl = $('#aiFocusDD'), zoneEl = $('#aiFocusZone'), metaEl = $('#aiFocusMeta'), goEl = $('#aiFocusGo');
    if (!tickerEl || !metaEl) return;
    var code = focusCode();
    var item = code ? findWatch(code) : null;
    var dd = item ? drawdownOf(item) : null;
    if (!item) {
      tickerEl.textContent = '—'; ddEl.textContent = '—';
      zoneEl.textContent = '—'; zoneEl.className = 'af-zone depth-tag';
      metaEl.innerHTML = '<span class="af-empty">와치리스트에 가격이 입력된 종목이 없습니다.</span>';
      if (goEl) goEl.disabled = true;
      return;
    }
    tickerEl.textContent = item.code + ' · ' + item.name;
    ddEl.textContent = dd === null ? '—' : pct(dd);
    var dp = depthOf(dd);
    zoneEl.textContent = dp.label;
    zoneEl.className = 'af-zone depth-tag ' + dp.cls;
    if (goEl) goEl.disabled = false;

    var bt = aiBtOf(item.code), nw = aiNewsOf(item.code);
    var html = '';
    if (bt) {
      html += '<span class="af-metric">실측 승률 <b class="num">' + (bt.win_rate === null || bt.win_rate === undefined ? '표본 없음' : fmt(parseNum(bt.win_rate), 1) + '%') + '</b></span>' +
        '<span class="af-metric">5Y 보정 <b class="num">' + fmt(parseNum(bt.win_rate_shrunk), 1) + '%</b> <em class="num">(n=' + esc(String(bt.n_events)) + ')</em></span>' +
        (bt.low_sample ? '<span class="af-warn">표본 적음</span>' : '');
    }
    if (nw) {
      var lbl = newsLabelOf(nw.label);
      html += '<span class="news-badge nb-' + lbl.cls + '">뉴스 예비 판독: ' + esc(lbl.ko) + '</span>';
    }
    if (!bt && !nw) {
      html = '<span class="af-empty">AI 데이터 대기 — snapshot.json 자동 갱신(매일 07:00 KST) 시 표시됩니다.</span>';
    }
    metaEl.innerHTML = html;
  }

  function flashKelly() {
    var card = $('#kellyCard');
    if (!card) return;
    if (card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.remove('flash');
    void card.offsetWidth;
    card.classList.add('flash');
    setTimeout(function () { card.classList.remove('flash'); }, 2200);
  }

  /* ─────────────────────────── 30/30/40 calculator ─────────────────────────── */
  var TRANCHE = [
    { n: 1, pct: 0.30, drop: 0.15 },
    { n: 2, pct: 0.30, drop: 0.25 },
    { n: 3, pct: 0.40, drop: 0.35 }
  ];

  function calcCurrency(ticker) {
    var item = findWatch(ticker);
    if (item) return item.currency;
    return /^\d{6}$/.test(ticker || '') ? 'KRW' : 'USD';
  }
  function calcFxRate(currency) {
    if (currency === 'KRW') return 1;
    var v = parseNum(state.crisis.values.usdkrw);
    return (v && v > 0) ? v : null;
  }
  function calcLadder(peak, budget, capPct, fx) {
    var rows = TRANCHE.map(function (t) {
      var price = peak * (1 - t.drop);
      var amount = budget * t.pct;
      var shares = (price > 0 && fx > 0) ? amount / (price * fx) : 0;
      return { n: t.n, pct: t.pct, drop: t.drop, price: price, amount: amount, shares: shares, krwPerShare: price * fx };
    });
    var totalShares = rows.reduce(function (s, r) { return s + r.shares; }, 0);
    var invested = rows.reduce(function (s, r) { return s + r.amount; }, 0);
    var avgPrice = totalShares > 0 ? (invested / fx) / totalShares : 0;
    var cap = capPct / 100;
    var stopPrice = avgPrice * (1 - cap);
    var maxLoss = invested * cap;
    var halfTpPrice = peak * 0.85;
    var halfShares = totalShares / 2;
    var halfTpProfit = (halfTpPrice - avgPrice) * halfShares * fx;
    return {
      rows: rows,
      totalShares: totalShares,
      invested: invested,
      avgPrice: avgPrice,
      avgVsPeakPct: peak > 0 ? (avgPrice / peak - 1) * 100 : null,
      stopPrice: stopPrice,
      maxLoss: maxLoss,
      maxLossPct: invested > 0 ? (maxLoss / invested * 100) : null,
      halfTpPrice: halfTpPrice,
      halfShares: halfShares,
      halfTpProfit: halfTpProfit,
      halfTpPctOfBudget: invested > 0 ? (halfTpProfit / invested * 100) : null,
      stopBefore3: stopPrice > rows[2].price
    };
  }

  function calcPeakValue() {
    var item = findWatch(state.calc.ticker);
    return state.calc.peak !== null ? state.calc.peak : (item ? item.peak : null);
  }

  function syncCalcInputs() {
    var sel = $('#calcTicker');
    if (!sel) return;
    // 관찰 전용(SPCX)은 계산기 대상에서 제외 (현재 선택된 경우에만 예외로 유지)
    var calcItems = state.watchlist.filter(function (w) { return !w.watchOnly || w.code === state.calc.ticker; });
    var codes = calcItems.map(function (w) { return w.code; });
    var opts = calcItems.map(function (w) {
      return '<option value="' + esc(w.code) + '">' + esc(w.code) + ' · ' + esc(w.name) + '</option>';
    }).join('');
    if (state.calc.ticker && codes.indexOf(state.calc.ticker) < 0) {
      opts += '<option value="' + esc(state.calc.ticker) + '">' + esc(state.calc.ticker) + ' (와치리스트 없음)</option>';
    }
    if (!opts) opts = '<option value="">와치리스트에 종목 없음</option>';
    sel.innerHTML = opts;
    sel.value = state.calc.ticker || '';
    var peak = calcPeakValue();
    $('#calcPeak').value = (peak === null) ? '' : peak;
    $('#calcBudget').value = fmtInt(state.calc.budget);
    $('#calcCap').value = state.calc.capPct;
    $('#calcPeakUnit').textContent = '(' + calcCurrency(state.calc.ticker) + ')';
  }

  function renderCalc() {
    var ticker = state.calc.ticker;
    var currency = calcCurrency(ticker);
    var fx = calcFxRate(currency);
    var peak = calcPeakValue();
    var budget = state.calc.budget;
    var capPct = state.calc.capPct;

    $('#calcCurBadge').textContent = currency;

    var fxLine = $('#calcFx');
    if (currency === 'KRW') fxLine.textContent = '국내 종목 — 원화 그대로 계산합니다 (환율 미적용).';
    else if (fx === null) fxLine.textContent = '⚠ 적용 환율 없음 — 위기 레이더의 원/달러 값을 입력하면 원화 환산까지 계산됩니다.';
    else fxLine.textContent = '적용 환율 ' + fmt(fx, 2) + '원/USD · 위기 레이더의 원/달러 값 (수정하면 함께 반영)';

    var rowsEl = $('#calcRows'), sumEl = $('#calcSummary'), warnEl = $('#calcWarn');
    if (peak === null || !(peak > 0) || !(budget > 0) || fx === null || fx <= 0) {
      rowsEl.innerHTML = '<div class="calc-empty">고점가와 예산을 입력하면 1·2·3차 목표가·수량이 자동 계산됩니다.</div>';
      sumEl.innerHTML = '';
      warnEl.hidden = true;
      return;
    }

    var L = calcLadder(peak, budget, capPct, fx);
    var priceFmt = function (p) { return currency === 'USD' ? '$' + fmt(p, 2) : fmtInt(p) + '원'; };

    rowsEl.innerHTML = '<div class="calc-tr head"><span>회차</span><span>목표가</span><span>투입</span><span>수량</span></div>' +
      L.rows.map(function (r) {
        var sub = currency === 'USD' ? won(r.krwPerShare) + '/주' : '고점 −' + Math.round(r.drop * 100) + '%';
        return '<div class="calc-tr" data-row="' + r.n + '">' +
          '<span class="c-round"><b>' + r.n + '차</b><em>' + Math.round(r.pct * 100) + '%</em></span>' +
          '<span class="c-price" data-col="price">' + priceFmt(r.price) + '<small>' + sub + '</small></span>' +
          '<span class="c-amount" data-col="amount">' + won(r.amount) + '</span>' +
          '<span class="c-shares" data-col="shares">' + fmt(r.shares, 4) + '주</span>' +
        '</div>';
      }).join('');

    sumEl.innerHTML =
      '<div class="cs-item"><span class="k">평균 단가</span><span class="v" data-k="avg">' + priceFmt(L.avgPrice) + '</span>' +
        '<span class="s" data-k="avgVsPeak">고점 대비 ' + pct(L.avgVsPeakPct) + '</span></div>' +
      '<div class="cs-item"><span class="k">총 수량</span><span class="v" data-k="totalShares">' + fmt(L.totalShares, 4) + '주</span>' +
        '<span class="s">3회 전량 체결 기준</span></div>' +
      '<div class="cs-item danger"><span class="k">최대 손실 한도</span><span class="v" data-k="maxloss">−' + won(L.maxLoss) + '</span>' +
        '<span class="s" data-k="maxlossPct">예산의 −' + fmt(L.maxLossPct, 1) + '%</span></div>' +
      '<div class="cs-item"><span class="k">손절 기준가</span><span class="v" data-k="stopprice">' + priceFmt(L.stopPrice) + '</span>' +
        '<span class="s">평단 −' + fmt(capPct, 0) + '% · 닿으면 전량 정리</span></div>' +
      '<div class="cs-item good"><span class="k">반익절 목표가 · 고점 85%</span><span class="v" data-k="halftp">' + priceFmt(L.halfTpPrice) + '</span>' +
        '<span class="s">절반 ' + fmt(L.halfShares, 4) + '주 매도 시 <b data-k="halftpprofit">+' + won(L.halfTpProfit) + '</b></span></div>' +
      '<div class="cs-item"><span class="k">반익절 시 예산 대비</span><span class="v" data-k="halftppct">' + pct(L.halfTpPctOfBudget) + '</span>' +
        '<span class="s">나머지 절반은 악재 해소 확인 후</span></div>';

    if (L.stopBefore3) {
      warnEl.hidden = false;
      warnEl.textContent = '손절 기준가(' + priceFmt(L.stopPrice) + ')가 3차 목표가(' + priceFmt(L.rows[2].price) + ')보다 높습니다 — 3차까지 가기 전에 손절이 걸리는 구조예요. 최대 허용 손실을 키우거나 회차 간격을 조정하세요.';
    } else {
      warnEl.hidden = true;
      warnEl.textContent = '';
    }
  }

  /* ─────────────────────────── Kelly position sizing ─────────────────────────── */
  var KELLY_MODES = {
    quarter: { mult: 0.25, label: '쿼터 켈리 0.25×' },
    half: { mult: 0.5, label: '하프 켈리 0.5×' },
    full: { mult: 1.0, label: '풀 켈리 1.0× (참고용)' }
  };

  function kellyCalc(pPct, winPct, lossPct, mult, base) {
    var p = pPct / 100;
    if (!(pPct > 0) || !(pPct < 100) || !(winPct > 0) || !(lossPct > 0)) return null;
    var b = winPct / lossPct;
    var fFull = p - (1 - p) / b;
    var fApplied = Math.max(0, fFull) * mult;
    var amount = Math.max(0, base) * fApplied;
    var amtR = Math.round(amount);
    var t1 = Math.round(amtR * 0.30);
    var t2 = Math.round(amtR * 0.30);
    var t3 = amtR - t1 - t2;
    return {
      b: b, fFull: fFull, fFullPct: fFull * 100,
      fApplied: fApplied, fAppliedPct: fApplied * 100,
      positive: fFull > 0,
      amount: amount, amountRounded: amtR, t1: t1, t2: t2, t3: t3
    };
  }

  function syncKellyInputs() {
    var k = state.kelly;
    $('#kellyP').value = k.winRatePct;
    $('#kellyWin').value = k.avgWinPct;
    $('#kellyLoss').value = k.avgLossPct;
  }

  function renderKellySource() {
    var el = $('#kellySource');
    if (!el) return;
    var s = state.kelly.source;
    if (s && s.code) {
      el.textContent = s.label + ' 적용됨' +
        (s.winRate !== null && s.winRate !== undefined
          ? ' (' + fmt(s.winRate, 1) + '% · n=' + (s.n === null || s.n === undefined ? '—' : s.n) + ')' : '');
      el.className = 'src-on';
      el.title = '워치리스트 AI 백테스트의 Laplace 보정 승률을 예상 승률 p에 적용했습니다';
    } else {
      el.textContent = '수동 입력';
      el.className = 'src-manual';
      el.title = '직접 입력한 예상 승률 p';
    }
  }

  function renderKellyAlloc(r) {
    var el = $('#kellyAlloc');
    if (!el) return;
    if (!r) { el.className = 'kelly-alloc'; el.innerHTML = ''; return; }
    var amt = r.amountRounded, a1 = r.t1, a2 = r.t2, a3 = r.t3;
    var tot = a1 + a2 + a3;
    var w1 = tot > 0 ? (a1 / tot * 100) : 30;
    var w2 = tot > 0 ? (a2 / tot * 100) : 30;
    var w3 = tot > 0 ? (a3 / tot * 100) : 40;
    el.className = 'kelly-alloc' + (amt <= 0 ? ' zero' : '');
    el.innerHTML =
      '<div class="ka-head"><span>30 / 30 / 40 분할 배분</span><b class="num">' + won(amt) + '</b></div>' +
      '<div class="ka-bar" aria-hidden="true">' +
        '<i class="ka-s1" style="width:' + w1.toFixed(2) + '%"></i>' +
        '<i class="ka-s2" style="width:' + w2.toFixed(2) + '%"></i>' +
        '<i class="ka-s3" style="width:' + w3.toFixed(2) + '%"></i>' +
      '</div>' +
      '<div class="ka-legend">' +
        '<div class="ka-item s1"><span class="k">1차 · 30%</span><b class="num">' + won(a1) + '</b></div>' +
        '<div class="ka-item s2"><span class="k">2차 · 30%</span><b class="num">' + won(a2) + '</b></div>' +
        '<div class="ka-item s3"><span class="k">3차 · 40%</span><b class="num">' + won(a3) + '</b></div>' +
      '</div>';
  }

  function renderKellyEv(k, valid) {
    var el = $('#kellyEv');
    if (!el) return;
    if (!valid) { el.textContent = '기댓값 —'; el.className = 'ev-pill'; return; }
    var p = k.winRatePct / 100;
    var ev = p * k.avgWinPct - (1 - p) * k.avgLossPct;
    var txt = (ev > 0 ? '+' : ev < 0 ? '−' : '') + Math.abs(ev).toFixed(2) + '%';
    if (ev > 0) { el.textContent = '기댓값 ' + txt + ' · 유리'; el.className = 'ev-pill good'; }
    else if (ev < 0) { el.textContent = '기댓값 ' + txt + ' · 음수 · 진입 금지'; el.className = 'ev-pill bad'; }
    else { el.textContent = '기댓값 0.00% · 중립'; el.className = 'ev-pill'; }
  }

  function renderKelly() {
    var k = state.kelly;
    var mode = KELLY_MODES[k.mode] || KELLY_MODES.half;
    var seed = state.experiment.seed;

    $$('#kellyMode button').forEach(function (b) { b.classList.toggle('on', b.dataset.km === k.mode); });
    $('#kellyModeLabel').textContent = mode.label;
    $('#kellyMult').textContent = String(mode.mult);
    $('#kellyBaseNote').textContent = '시드 ' + won(seed) + ' 기준';
    renderKellySource();

    var r = kellyCalc(k.winRatePct, k.avgWinPct, k.avgLossPct, mode.mult, seed);
    var appliedEl = $('#kellyApplied'), fullEl = $('#kellyFull');
    var splitEl = $('#kellySplit'), warnEl = $('#kellyWarn');

    if (!r) {
      renderKellyEv(k, false);
      renderKellyAlloc(null);
      appliedEl.textContent = '—'; appliedEl.classList.remove('zero');
      fullEl.textContent = '—';
      splitEl.className = 'kelly-split';
      splitEl.innerHTML = '<div class="ks-item ks-main"><span class="k">추천 금액</span><span class="v num" data-ko="amount">—</span></div>' +
        '<div class="ks-item"><span class="k">1차 · 30%</span><span class="v num" data-ko="t1">—</span></div>' +
        '<div class="ks-item"><span class="k">2차 · 30%</span><span class="v num" data-ko="t2">—</span></div>' +
        '<div class="ks-item"><span class="k">3차 · 40%</span><span class="v num" data-ko="t3">—</span></div>';
      warnEl.hidden = false; warnEl.className = 'kelly-warn';
      warnEl.textContent = '승률(1~99%), 목표 이익(%), 손실(%)을 0보다 크게 입력하세요.';
      return;
    }

    fullEl.textContent = (r.fFullPct > 0 ? '+' : '') + fmt(r.fFullPct, 2) + '%';
    appliedEl.textContent = fmt(r.fAppliedPct, 2) + '%';
    appliedEl.classList.toggle('zero', !r.positive || r.fAppliedPct === 0);
    renderKellyEv(k, true);
    renderKellyAlloc(r);
    splitEl.className = 'kelly-split' + ((!r.positive || r.fAppliedPct === 0) ? ' zero' : '');
    splitEl.innerHTML =
      '<div class="ks-item ks-main"><span class="k">추천 금액 · ' + fmt(r.fAppliedPct, 2) + '%</span><span class="v num" data-ko="amount">' + won(r.amountRounded) + '</span></div>' +
      '<div class="ks-item"><span class="k">1차 · 30%</span><span class="v num" data-ko="t1">' + won(r.t1) + '</span></div>' +
      '<div class="ks-item"><span class="k">2차 · 30%</span><span class="v num" data-ko="t2">' + won(r.t2) + '</span></div>' +
      '<div class="ks-item"><span class="k">3차 · 40%</span><span class="v num" data-ko="t3">' + won(r.t3) + '</span></div>';

    if (!r.positive || r.fAppliedPct === 0) {
      warnEl.hidden = false; warnEl.className = 'kelly-warn bad';
      warnEl.textContent = '기댓값 마이너스 — 진입 금지 (0원). 승률·손익비(이익 ÷ 손실)를 다시 점검하세요.';
    } else if (k.mode === 'full') {
      warnEl.hidden = false; warnEl.className = 'kelly-warn';
      warnEl.textContent = '풀 켈리(1.0×)는 참고용 — 변동성이 크고 한 번의 오판으로 시드가 크게 줄 수 있어요. 실전은 하프 켈리 이하를 권장합니다.';
    } else if (r.fAppliedPct > 25) {
      warnEl.hidden = false; warnEl.className = 'kelly-warn';
      warnEl.textContent = '추천 비중이 시드의 25%를 넘습니다 — 한 종목 집중을 피하고 위 30/30/40 계산기의 최대 손실 한도도 함께 확인하세요.';
    } else {
      warnEl.hidden = true; warnEl.textContent = '';
    }
  }

  /* ─────────────────────────── hero · compounding ─────────────────────────── */
  function swingsNeeded(seed, target, r) {
    if (!(seed > 0) || !(target > seed)) return 0;
    return Math.ceil(Math.log(target / seed) / Math.log(1 + r) - 1e-9);
  }

  function renderHero() {
    var seed = state.experiment.seed;
    var seedEl = $('#heroSeed');
    if (document.activeElement !== seedEl) seedEl.value = fmtInt(seed);
    $('#heroSeedSub').textContent = '잃어도 되는 돈 · 생활비·코어와 분리된 실험 전용';

    var next = seed * 2;
    $('#heroNextGoal').textContent = won(next);

    var recs = state.trackRecord.slice().sort(function (a, b) { return a.year - b.year; });
    var startCap = recs.length ? recs[0].start : seed;
    var span = next - startCap;
    var prog = span > 0 ? clamp((seed - startCap) / span, 0, 1) * 100 : 0;
    $('#heroNextSub').textContent = '남은 금액 +' + won(Math.max(next - seed, 0)) + ' · 시작 ' + won(startCap) + ' 대비 ' + fmt(prog, 0) + '%';
    $('#heroGoalBar').style.width = prog.toFixed(1) + '%';

    $('#heroRecord').innerHTML = recs.length ? recs.map(function (t) {
      var p = t.start > 0 ? (t.end / t.start - 1) * 100 : null;
      return '<div class="rec-row"><span class="rec-year">' + esc(String(t.year)) + '</span>' +
        '<span class="rec-flow"><span class="rf-full"><b>' + esc(shortWon(t.start)) + '</b> → <b>' + esc(shortWon(t.end)) + '</b></span>' +
        '<span class="rf-short"><b>' + esc(shortWon(t.start).replace(' 원', '')) + '</b> → <b>' + esc(shortWon(t.end).replace(' 원', '')) + '</b></span></span>' +
        '<span class="rec-pct' + (p !== null && p < 0 ? ' down' : '') + '">' + (p === null ? '—' : pct(p, 0)) + '</span></div>';
    }).join('') : '<div class="hero-sub">전적을 입력하세요</div>';

    var n100 = swingsNeeded(seed, next, 1.0);
    var n50 = swingsNeeded(seed, next, 0.5);
    var n30 = swingsNeeded(seed, next, 0.3);
    $('#heroTrackNow').textContent = '다음 목표(×2)까지 필요한 스윙';
    $('#heroTrackChips').innerHTML =
      '<span class="tchip primary">+100% <b>' + n100 + '회</b></span>' +
      '<span class="tchip">+50% <b>' + n50 + '회</b></span>' +
      '<span class="tchip">+30% <b>' + n30 + '회</b></span>';

    var far = 10000000;
    if (seed > 0 && seed < far) {
      $('#heroTrackFar').textContent = '1,000만 원까지 +100% ' + swingsNeeded(seed, far, 1.0) + '회 · +30% ' + swingsNeeded(seed, far, 0.3) + '회';
    } else if (seed >= far) {
      $('#heroTrackFar').textContent = '이미 1,000만 원 이상 — 복리 트랙에서 목표를 올려보세요';
    } else {
      $('#heroTrackFar').textContent = '';
    }
  }

  function renderLadder() {
    var seed = state.experiment.seed;
    var target = state.experiment.simTarget;
    var host = $('#ladderTrack');
    if (seed > 0) {
      var vals = [], v = seed, k;
      for (k = 0; k < 14 && v <= 1e12; k++) { vals.push(v); v *= 2; }
      var tgtK = target > seed ? -1 : -1;
      for (k = 0; k < vals.length; k++) { if (vals[k] >= target && target > seed) { tgtK = k; break; } }
      host.innerHTML = vals.map(function (x, i) {
        var label = i === 0 ? '현재 시드' : (i === tgtK ? '목표 · ×' + Math.pow(2, i) : '×' + Math.pow(2, i));
        return '<div class="lchip' + (i === 0 ? ' now' : '') + (i === tgtK ? ' tgt' : '') + '"><span class="lv">' + esc(shortWon(x)) + '</span><span class="lx">' + label + '</span></div>';
      }).join('');
    } else {
      host.innerHTML = '<div class="lchip now"><span class="lv">—</span><span class="lx">시드를 입력하세요</span></div>';
    }

    var tEl = $('#simTarget');
    if (document.activeElement !== tEl) tEl.value = fmtInt(target);

    var need = (seed > 0 && target > seed) ? target / seed : null;
    $('#simNeed').textContent = need === null
      ? (seed > 0 && target > 0 && target <= seed ? '이미 목표 이상 — 목표를 올려보세요' : '시드·목표를 입력하세요')
      : '필요 배수 ×' + fmt(need, 2) + ' (+' + fmt((need - 1) * 100, 0) + '%)';

    var rates = [[1.0, '+100% (2배)'], [0.5, '+50%'], [0.3, '+30%']];
    $('#simTable').innerHTML = rates.map(function (r) {
      var rate = r[0], label = r[1];
      var n = swingsNeeded(seed, target, rate);
      return '<div class="sim-cell"><div class="k">' + label + '</div>' +
        '<div class="v">' + (seed > 0 && target > 0 ? n : '—') + '<small>회</small></div>' +
        '<div class="s">' + (need === null ? (seed > 0 && target > 0 ? '이미 달성' : '—') : '필요 수익 ×' + fmt(Math.pow(1 + rate, n), 2)) + '</div></div>';
    }).join('');
  }

  /* ─────────────────────────── MODULE 2 · journal ─────────────────────────── */
  var STATUS = {
    watch: { label: '관찰', cls: 'mute' },
    holding: { label: '보유중', cls: 'warn' },
    take: { label: '익절', cls: 'ok' },
    stop: { label: '손절', cls: 'bad' }
  };
  var STRATEGY = { event: '이벤트 드리븐', trend: '추세 추종', crisis: '위기 매수' };

  function entryPnl(e) {
    if (e.amount === null || e.resultPct === null) return null;
    return e.amount * e.resultPct / 100;
  }
  function signedWon(n) {
    if (n > 0) return '+' + won(n);
    if (n < 0) return '−' + won(Math.abs(n));
    return won(0);
  }

  function journalCardHTML(e) {
    var st = STATUS[e.status] || STATUS.watch;
    var rp = e.resultPct;
    var pnl = entryPnl(e);
    var resultHtml;
    if (rp !== null || pnl !== null) {
      resultHtml = '결과 <b class="' + (rp !== null && rp < 0 ? 'down' : 'up') + '">' + (rp === null ? '—' : pct(rp)) + '</b>' +
        (pnl !== null ? ' · <b class="' + (pnl < 0 ? 'down' : 'up') + '">' + signedWon(pnl) + '</b>' : '');
    } else {
      resultHtml = (e.status === 'take' || e.status === 'stop') ? '결과 수익률 미입력' : '진행 중';
    }
    var meta = [];
    if (e.entryDate) meta.push('진입일 <b>' + esc(e.entryDate) + '</b>');
    meta.push('전략 <b>' + esc(STRATEGY[e.strategy] || STRATEGY.event) + '</b>');
    if (e.amount !== null) meta.push('투입 <b>' + won(e.amount) + '</b>');
    if (e.avgPrice !== null) meta.push('평단 <b>' + fmt(e.avgPrice, e.avgPrice < 1000 ? 2 : 0) + '</b>');
    var block = function (k, txt) { return '<div><span class="k">' + k + '</span><p>' + (txt ? esc(txt) : '—') + '</p></div>'; };

    return '<article class="jcard status-' + e.status + '" data-id="' + esc(e.id) + '">' +
      '<div class="jcard-top">' +
        '<div class="jcard-id"><span class="round-badge">ROUND #' + e.round + '</span><span class="jticker">' + esc(e.ticker) + '</span></div>' +
        '<span class="badge badge-' + st.cls + '" data-out="status">' + st.label + '</span>' +
      '</div>' +
      '<div class="jcard-meta">' + meta.join('<span class="dot">·</span>') + '</div>' +
      '<div class="jcard-body">' +
        block('악재 가설', e.thesis) +
        block('손절 / 무효화 조건', e.stopPlan) +
        block('악재 해소 익절 목표', e.takePlan) +
      '</div>' +
      (e.memo ? '<div class="jcard-memo"><span class="k">메모</span><p>' + esc(e.memo) + '</p></div>' : '') +
      '<div class="jcard-foot">' +
        '<span class="jresult" data-out="result">' + resultHtml + '</span>' +
        '<div class="jactions">' +
          '<button type="button" class="btn btn-sm" data-act="close">청산 처리</button>' +
          '<button type="button" class="btn btn-sm" data-act="edit">수정</button>' +
          '<button type="button" class="btn btn-sm btn-danger-ghost" data-act="del">삭제</button>' +
        '</div>' +
      '</div>' +
    '</article>';
  }

  function renderJournal() {
    var list = state.journal.slice().sort(function (a, b) {
      return (b.round - a.round) || String(b.createdAt).localeCompare(String(a.createdAt));
    });
    $('#journalList').innerHTML = list.map(journalCardHTML).join('');
    $('#journalEmpty').hidden = list.length > 0;

    var total = state.journal.length;
    var counts = { watch: 0, holding: 0, take: 0, stop: 0 };
    state.journal.forEach(function (e) { counts[e.status] = (counts[e.status] || 0) + 1; });
    var closed = state.journal.filter(function (e) { return (e.status === 'take' || e.status === 'stop') && e.resultPct !== null; });
    var wins = closed.filter(function (e) { return e.resultPct > 0; }).length;
    var winRate = closed.length ? (wins / closed.length * 100) : null;
    var avgPct = closed.length ? (closed.reduce(function (s, e) { return s + e.resultPct; }, 0) / closed.length) : null;
    var pnls = closed.map(entryPnl).filter(function (v) { return v !== null; });
    var totalPnl = pnls.length ? pnls.reduce(function (s, v) { return s + v; }, 0) : null;

    var chips = [
      '<span class="stat">총 라운드 <b>' + total + '</b></span>',
      '<span class="stat warn">보유중 <b>' + counts.holding + '</b></span>',
      '<span class="stat">관찰 <b>' + counts.watch + '</b></span>',
      '<span class="stat ok">익절 <b>' + counts.take + '</b></span>',
      '<span class="stat bad">손절 <b>' + counts.stop + '</b></span>',
      '<span class="stat">승률 <b>' + (winRate === null ? '—' : fmt(winRate, 0) + '%') + '</b></span>',
      '<span class="stat">평균 수익률 <b>' + (avgPct === null ? '—' : pct(avgPct)) + '</b></span>',
      '<span class="stat' + (totalPnl !== null && totalPnl < 0 ? ' bad' : totalPnl > 0 ? ' ok' : '') + '">청산 누적 손익 <b>' + (totalPnl === null ? '—' : signedWon(totalPnl)) + '</b></span>'
    ];
    $('#jStats').innerHTML = chips.join('');
  }

  function openTradeModal(entry, opts) {
    var isEdit = !!entry;
    var nextRound = state.journal.reduce(function (m, e) { return Math.max(m, e.round || 0); }, 0) + 1;
    var e = entry || {
      round: nextRound, ticker: '', entryDate: todayString(), strategy: 'event', amount: null, avgPrice: null,
      thesis: '', stopPlan: '', takePlan: '', status: 'watch', resultPct: null, memo: ''
    };

    var html = '<div class="modal-backdrop" data-modal-backdrop>' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle">' +
        '<div class="modal-head"><h3 id="modalTitle">' + (isEdit ? '매매 기록 수정 · ROUND #' + e.round : '새 매매 기록') + '</h3>' +
          '<button type="button" class="icon-btn" data-close aria-label="닫기">✕</button></div>' +
        '<form id="tradeForm" class="form-grid" autocomplete="off">' +
          '<div class="form-row two">' +
            '<label class="field"><span>Round #</span><input id="f-round" class="num" type="number" min="1" step="1" value="' + e.round + '"></label>' +
            '<label class="field"><span>상태</span><select id="f-status">' + Object.keys(STATUS).map(function (k) {
              return '<option value="' + k + '"' + (e.status === k ? ' selected' : '') + '>' + STATUS[k].label + '</option>';
            }).join('') + '</select></label>' +
          '</div>' +
          '<div class="form-row two">' +
            '<label class="field"><span>종목 *</span><input id="f-ticker" type="text" required placeholder="예: 현대차 005380" value="' + esc(e.ticker) + '"></label>' +
            '<label class="field"><span>진입일</span><input id="f-entryDate" type="date" value="' + esc(e.entryDate || '') + '"></label>' +
          '</div>' +
          '<div class="form-row three">' +
            '<label class="field"><span>전략</span><select id="f-strategy">' + Object.keys(STRATEGY).map(function (k) {
              return '<option value="' + k + '"' + (e.strategy === k ? ' selected' : '') + '>' + STRATEGY[k] + '</option>';
            }).join('') + '</select></label>' +
            '<label class="field"><span>투입금액 (원)</span><input id="f-amount" class="num" type="text" inputmode="numeric" placeholder="예: 200,000" value="' + (e.amount === null ? '' : fmtInt(e.amount)) + '"></label>' +
            '<label class="field"><span>평단 (선택)</span><input id="f-avgPrice" class="num" type="number" step="any" inputmode="decimal" value="' + (e.avgPrice === null ? '' : e.avgPrice) + '"></label>' +
          '</div>' +
          '<label class="field"><span>악재 가설 (왜 떨어졌고, 왜 일시적인가)</span><textarea id="f-thesis" rows="2" placeholder="예: 일회성 리콜 비용 — 판매 회복이 확인되면 해소">' + esc(e.thesis) + '</textarea></label>' +
          '<div class="form-row two">' +
            '<label class="field"><span>손절 / 무효화 조건</span><textarea id="f-stopPlan" rows="2" placeholder="예: 평단 −15% 가격 손절선 + 가설이 깨지는 공시 (2중 잠금)">' + esc(e.stopPlan) + '</textarea></label>' +
            '<label class="field"><span>악재 해소 익절 목표</span><textarea id="f-takePlan" rows="2" placeholder="예: 고점 85% 회복 / 악재 해소 공시 확인">' + esc(e.takePlan) + '</textarea></label>' +
          '</div>' +
          '<div class="form-row two">' +
            '<label class="field"><span>결과 수익률 (%) <em>익절·손절 시</em></span><input id="f-resultPct" class="num" type="number" step="0.1" inputmode="decimal" value="' + (e.resultPct === null ? '' : e.resultPct) + '"></label>' +
            '<label class="field"><span>결과 손익 (원) <em>자동 계산</em></span><input id="f-resultPnl" class="num" type="text" readonly value=""></label>' +
          '</div>' +
          '<label class="field"><span>메모</span><textarea id="f-memo" rows="2">' + esc(e.memo) + '</textarea></label>' +
          '<div class="modal-foot">' +
            '<button type="button" class="btn btn-ghost" data-close>취소</button>' +
            '<button type="submit" class="btn btn-primary" id="btnSaveTrade">저장</button>' +
          '</div>' +
        '</form>' +
      '</div>' +
    '</div>';

    openModal(html);
    var form = $('#tradeForm');
    var updPnl = function () {
      var amt = parseNum($('#f-amount').value);
      var rp = parseNum($('#f-resultPct').value);
      $('#f-resultPnl').value = (amt !== null && rp !== null) ? signedWon(amt * rp / 100) : '';
    };
    $('#f-amount').addEventListener('input', function (ev) {
      var raw = ev.target.value.replace(/[^\d]/g, '');
      ev.target.value = raw === '' ? '' : fmtInt(Number(raw));
      updPnl();
    });
    $('#f-resultPct').addEventListener('input', updPnl);
    updPnl();

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var ticker = ($('#f-ticker').value || '').trim();
      if (!ticker) { showToast('종목을 입력하세요', 'err'); $('#f-ticker').focus(); return; }
      var round = Math.max(1, Math.round(parseNum($('#f-round').value) || nextRound));
      var data = {
        round: round,
        ticker: ticker,
        entryDate: $('#f-entryDate').value || '',
        strategy: $('#f-strategy').value,
        amount: parseNum($('#f-amount').value),
        avgPrice: parseNum($('#f-avgPrice').value),
        thesis: $('#f-thesis').value.trim(),
        stopPlan: $('#f-stopPlan').value.trim(),
        takePlan: $('#f-takePlan').value.trim(),
        status: $('#f-status').value,
        resultPct: parseNum($('#f-resultPct').value),
        memo: $('#f-memo').value.trim()
      };
      if (isEdit) {
        Object.assign(entry, data, { updatedAt: nowISO() });
        showToast('ROUND #' + round + ' 기록을 수정했어요');
      } else {
        var id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        state.journal.push(Object.assign({ id: id, createdAt: nowISO(), updatedAt: nowISO() }, data));
        showToast('ROUND #' + round + ' 매매 기록을 저장했어요');
      }
      saveNow(); closeModal(); renderJournal();
    });

    if (opts && opts.focus) {
      setTimeout(function () { var f = $(opts.focus); if (f) f.focus(); }, 30);
    }
  }

  /* ─────────────────────────── track record ─────────────────────────── */
  function trackPctText(t) {
    if (!(t.start > 0)) return '—';
    var p = (t.end / t.start - 1) * 100;
    return (p > 0 ? '+' : '') + p.toFixed(0) + '%';
  }

  function renderTrackRows() {
    var host = $('#trackRows');
    var rows = state.trackRecord.map(function (t, i) {
      return '<div class="trow" data-idx="' + i + '">' +
        '<span class="badge badge-real">실적 기록</span>' +
        '<input class="tyear num" data-tf="year" type="number" step="1" value="' + esc(t.year) + '" aria-label="연도">' +
        '<input class="num" data-tf="start" type="text" inputmode="numeric" value="' + fmtInt(t.start) + '" aria-label="시작 자본 (원)">' +
        '<input class="num" data-tf="end" type="text" inputmode="numeric" value="' + fmtInt(t.end) + '" aria-label="종료 자본 (원)">' +
        '<span class="tpct num' + (t.end < t.start ? ' down' : '') + '" data-out="tpct">' + trackPctText(t) + '</span>' +
        '<button type="button" class="icon-btn" data-act="del" aria-label="' + esc(t.year) + ' 기록 삭제">✕</button>' +
        '<input class="tnote" data-tf="note" type="text" value="' + esc(t.note || '') + '" placeholder="메모 (선택)" aria-label="메모">' +
      '</div>';
    }).join('');
    var head = '<div class="trow thead"><span></span><span>연도</span><span>시작 자본 (원)</span><span>종료 자본 (원)</span><span>수익률</span><span></span></div>';
    if (!rows) {
      rows = '<div class="track-empty">' +
        '<p>아직 기록한 실전 전적이 없습니다. 연도별 시작·종료 자본을 입력하면 수익률과 누적이 자동 계산됩니다.</p>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-act="add-first">+ 내 실전 전적 추가</button>' +
        '</div>';
    }
    host.innerHTML = head + rows;
    updateTrackSummary();
  }

  function updateTrackSummary() {
    var recs = state.trackRecord.slice().sort(function (a, b) { return a.year - b.year; });
    var el = $('#trackSummary');
    if (!recs.length) { el.innerHTML = '기록이 없습니다. <b>+ 내 실전 전적 추가</b>로 시작하세요.'; return; }
    var first = recs[0], last = recs[recs.length - 1];
    var cum = first.start > 0 ? (last.end / first.start - 1) * 100 : null;
    var pcts = recs.filter(function (t) { return t.start > 0; }).map(function (t) { return (t.end / t.start - 1) * 100; });
    var avg = pcts.length ? pcts.reduce(function (s, v) { return s + v; }, 0) / pcts.length : null;
    el.innerHTML = '누적 <b>' + won(first.start) + '</b> → <b>' + won(last.end) + '</b> ' +
      '<span class="up num">' + (cum === null ? '' : (cum >= 0 ? '+' : '') + fmt(cum, 1) + '%') + '</span> · ' +
      recs.length + '개 연도 평균 <b>' + (avg === null ? '—' : (avg >= 0 ? '+' : '') + fmt(avg, 1) + '%') + '</b>';
  }

  function updateBackupMeta() {
    var el = $('#backupMeta');
    if (!el) return;
    el.textContent = '이 브라우저의 localStorage에 자동 저장됩니다' +
      (lastSavedAt ? ' · 마지막 저장 ' + kst(lastSavedAt) : '') +
      '. 폰·PC를 옮기거나 백업하려면 JSON 내보내기로 파일을 받아 두세요.';
  }

  /* ─────────────────────────── modal / toast ─────────────────────────── */
  var modalOnClose = null;
  var confirmResolve = null;

  function openModal(html, opts) {
    var root = $('#modalRoot');
    root.innerHTML = html;
    document.body.classList.add('modal-open');
    modalOnClose = (opts && opts.onClose) ? opts.onClose : null;
    $$('[data-close]', root).forEach(function (b) { b.addEventListener('click', closeModal); });
    var backdrop = $('.modal-backdrop', root);
    if (backdrop) backdrop.addEventListener('mousedown', function (e) { if (e.target === backdrop) closeModal(); });
    if (!(opts && opts.noFocus)) {
      var first = $('input:not([hidden]), select, textarea', root);
      if (first) setTimeout(function () {
        // 사용자가 모달 안 다른 필드에 이미 포커스를 줬으면 뺏지 않는다 (focus 경합 방지)
        if (!root.firstChild || (root.contains(document.activeElement) && document.activeElement !== document.body)) return;
        try { first.focus({ preventScroll: true }); } catch (e) {}
      }, 20);
    }
  }
  function closeModal() {
    var root = $('#modalRoot');
    if (!root.firstChild) return;
    root.innerHTML = '';
    document.body.classList.remove('modal-open');
    if (modalOnClose) { var cb = modalOnClose; modalOnClose = null; cb(); }
  }
  function confirmDialog(o) {
    return new Promise(function (resolve) {
      confirmResolve = resolve;
      openModal('<div class="modal-backdrop" data-modal-backdrop>' +
        '<div class="modal confirm" role="alertdialog" aria-modal="true" aria-labelledby="confirmTitle">' +
          '<div class="modal-head"><h3 id="confirmTitle">' + esc(o.title) + '</h3></div>' +
          '<div class="modal-body">' + o.body + '</div>' +
          '<div class="modal-foot">' +
            '<button type="button" class="btn btn-ghost" data-cancel>' + esc(o.cancelLabel || '취소') + '</button>' +
            '<button type="button" class="btn btn-danger" data-ok>' + esc(o.okLabel || '확인') + '</button>' +
          '</div>' +
        '</div>' +
      '</div>', {
        noFocus: true,
        onClose: function () { if (confirmResolve) { var r = confirmResolve; confirmResolve = null; r(false); } }
      });
      var root = $('#modalRoot');
      var okBtn = $('[data-ok]', root), cancelBtn = $('[data-cancel]', root);
      if (okBtn) okBtn.addEventListener('click', function () { var r = confirmResolve; confirmResolve = null; closeModal(); if (r) r(true); });
      if (cancelBtn) cancelBtn.addEventListener('click', function () { var r = confirmResolve; confirmResolve = null; closeModal(); if (r) r(false); });
    });
  }

  var toastTimer = null;
  function showToast(msg, type) {
    var el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast show' + (type === 'err' ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast' + (type === 'err' ? ' err' : ''); }, 2800);
  }

  /* ─────────────────────────── backup ─────────────────────────── */
  function stampNow() {
    var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); };
    return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }
  function exportJSON() {
    var payload = { app: 'han-invest-hub', version: 1, exportedAt: nowISO(), state: state };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = 'han-invest-hub-backup-' + stampNow() + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    showToast('JSON 백업 파일을 내려받았어요');
  }
  function importFromFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var parsed = JSON.parse(String(reader.result));
        var raw = (parsed && parsed.state && typeof parsed.state === 'object') ? parsed.state : parsed;
        if (!raw || typeof raw !== 'object' || !(('watchlist' in raw) || ('journal' in raw) || ('crisis' in raw) || ('experiment' in raw) || ('trackRecord' in raw))) {
          throw new Error('HAN INVEST HUB 백업 형식이 아니에요');
        }
        state = hydrate(raw);
        saveNow(); resetWatchUI(); renderAll(true);
        showToast('JSON 백업을 불러왔어요');
      } catch (err) {
        showToast('가져오기 실패: ' + err.message, 'err');
      }
    };
    reader.onerror = function () { showToast('파일을 읽지 못했어요', 'err'); };
    reader.readAsText(file);
  }
  function doReset() {
    confirmDialog({
      title: '전체 초기화',
      body: '와치리스트 입력값 · 계산기 · 매매 일지 · 전적 · 복리 목표 · 위기 레이더 입력값이 모두 <b>처음 상태로</b> 되돌아갑니다.<br>지금 데이터를 남기려면 먼저 <b>JSON 내보내기</b>로 백업하세요.',
      okLabel: '초기화'
    }).then(function (ok) {
      if (!ok) return;
      try { localStorage.removeItem(KEY); } catch (e) {}
      state = freshState(); saveNow(); resetWatchUI(); renderAll(true);
      showToast('초기값으로 되돌렸어요');
    });
  }

  /* ─────────────────────────── tabs ─────────────────────────── */
  var TABS = ['dip', 'journal', 'crisis'];
  function setTab(tab, opts) {
    if (TABS.indexOf(tab) < 0) tab = 'dip';
    $$('.tab-panel').forEach(function (p) { p.classList.toggle('active', p.id === 'panel-' + tab); });
    $$('.tab, .bn').forEach(function (b) {
      var on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (!(opts && opts.hash === false)) {
      try { history.replaceState(null, '', '#' + tab); } catch (e) {}
    }
    if (!(opts && opts.noScroll)) window.scrollTo(0, 0);
  }

  /* ─────────────────────────── events ─────────────────────────── */
  function bindEvents() {
    // tabs
    $$('.tab, .bn').forEach(function (b) {
      b.addEventListener('click', function () { setTab(b.dataset.tab); });
    });
    $('#topCrisisChip').addEventListener('click', function () { setTab('crisis'); });

    // global data-action buttons
    document.addEventListener('click', function (e) {
      var b = e.target.closest('[data-action]');
      if (!b) return;
      var act = b.dataset.action;
      if (act === 'export') exportJSON();
      else if (act === 'import') { var fi = $('#fileImport'); fi.value = ''; fi.click(); }
      else if (act === 'reset') doReset();
      else if (act === 'new-trade') openTradeModal(null);
    });

    // hero seed
    $('#heroSeed').addEventListener('input', function (e) {
      var raw = e.target.value.replace(/[^\d]/g, '');
      var n = raw === '' ? 0 : Math.min(Number(raw), 1e12);
      var oldSeed = state.experiment.seed;
      var wasAuto = state.experiment.simTarget === oldSeed * 2;
      state.experiment.seed = n;
      if (wasAuto) state.experiment.simTarget = n * 2;
      e.target.value = raw === '' ? '' : fmtInt(n);
      saveNow(); renderHero(); renderLadder(); renderKelly();
    });

    // kelly widget
    $('#kellyMode').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-km]');
      if (!b) return;
      state.kelly.mode = b.dataset.km;
      saveNow(); renderKelly();
    });
    [['kellyP', 'winRatePct', 0, 100], ['kellyWin', 'avgWinPct', 0, 10000], ['kellyLoss', 'avgLossPct', 0, 10000]].forEach(function (cfg) {
      $('#' + cfg[0]).addEventListener('input', function (e) {
        var v = parseNum(e.target.value);
        state.kelly[cfg[1]] = clamp(v === null ? 0 : v, cfg[2], cfg[3]);
        if (cfg[1] === 'winRatePct') state.kelly.source = null;
        saveNow(); renderKelly();
      });
    });

    // 오늘의 AI 신호 → 바로 분석
    var focusGo = $('#aiFocusGo');
    if (focusGo) {
      focusGo.addEventListener('click', function () {
        var code = focusCode();
        if (!code) return;
        setTab('dip', { hash: false, noScroll: true });
        if (watchUI.filter !== 'all' || watchUI.sector !== 'all' || watchUI.trend !== 'all') {
          watchUI.filter = 'all'; watchUI.sector = 'all'; watchUI.trend = 'all';
          applyWatchFilter();
        }
        var card = $$('.wcard').filter(function (c) { return c.dataset.code === code; })[0];
        if (!card) return;
        setCardOpen(card, true);
        var det = $('details.wnews', card);
        if (det) det.open = true;
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.remove('focus-flash');
        void card.offsetWidth;
        card.classList.add('focus-flash');
        setTimeout(function () { card.classList.remove('focus-flash'); }, 2400);
      });
    }

    // watchlist quick filter chips + sector pills + 200d trend pill + expand all
    var chips = $('#watchChips');
    if (chips) chips.addEventListener('click', function (e) {
      var b = e.target.closest('[data-wf]');
      if (!b) return;
      watchUI.filter = b.dataset.wf;
      applyWatchFilter();
    });
    var sectorChips = $('#sectorChips');
    if (sectorChips) sectorChips.addEventListener('click', function (e) {
      var b = e.target.closest('[data-sf]');
      if (!b) return;
      watchUI.sector = b.dataset.sf;
      applyWatchFilter();
    });
    var trendChips = $('#trendChips');
    if (trendChips) trendChips.addEventListener('click', function (e) {
      var b = e.target.closest('[data-tw]');
      if (!b) return;
      watchUI.trend = (watchUI.trend === b.dataset.tw) ? 'all' : b.dataset.tw;
      applyWatchFilter();
    });
    var expandAllBtn = $('#watchExpandAll');
    if (expandAllBtn) expandAllBtn.addEventListener('click', function () {
      var cards = visibleWatchCards();
      var allOpen = cards.length > 0 && cards.every(function (c) { return c.classList.contains('is-open'); });
      cards.forEach(function (c) { setCardOpen(c, !allOpen); });
    });
    var filterReset = $('#watchFilterReset');
    if (filterReset) filterReset.addEventListener('click', function () {
      watchUI.filter = 'all'; watchUI.sector = 'all'; watchUI.trend = 'all';
      applyWatchFilter();
    });

    // crisis inputs
    $('#crisisInputs').addEventListener('input', function (e) {
      var el = e.target.closest('input[data-field]');
      if (!el) return;
      var key = el.dataset.field;
      state.crisis.values[key] = parseNum(el.value);
      state.crisis.customAt = nowISO();
      if (key === 'usdkrw') state.crisis.krwFetch = null;
      saveNow(); renderCrisis(false); renderCalc();
    });

    $('#btnRestoreSnapshot').addEventListener('click', restoreSnapshot);
    $('#btnFetchKrw').addEventListener('click', fetchKrwOnline);
    $('#btnLoadSnapshotJson').addEventListener('click', function () {
      var btn = this;
      btn.disabled = true;
      fetch('./snapshot.json', { cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (j) {
          var r = applySnapshotJson(j, 'snapshot.json');
          showToast('snapshot.json에서 ' + r.count + '개 지표를 불러왔어요 · ' + state.crisis.asOf);
        })
        .catch(function (err) { showToast('snapshot.json 불러오기 실패: ' + err.message + ' — 파일 선택으로 직접 넣어보세요', 'err'); })
        .then(function () { btn.disabled = false; });
    });
    $('#fileSnapshot').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) handleSnapshotFile(f);
      e.target.value = '';
    });

    // watchlist (delegation)
    var grid = $('#watchGrid');
    grid.addEventListener('input', function (e) {
      var el = e.target, card = el.closest('.wcard');
      if (!card) return;
      var item = findWatch(card.dataset.code);
      if (!item) return;
      var f = el.dataset.f;
      if (f === 'price' || f === 'peak') {
        var oldPeak = item.peak;
        item[f] = parseNum(el.value);
        item.editedAt = nowISO();
        if (f === 'peak' && state.calc.ticker === item.code && (state.calc.peak === null || state.calc.peak === oldPeak)) {
          state.calc.peak = item.peak;
          $('#calcPeak').value = (item.peak === null) ? '' : item.peak;
        }
        saveNow(); updateWatchOutputs(card); renderCalc();
      }
    });
    grid.addEventListener('change', function (e) {
      var el = e.target, card = el.closest('.wcard');
      if (!card) return;
      var item = findWatch(card.dataset.code);
      if (!item) return;
      var f = el.dataset.f;
      if (f === 'f0' || f === 'f1' || f === 'f2') {
        item.filters[Number(f[1])] = !!el.checked;
        saveNow(); updateWatchOutputs(card);
      } else if (f === 'price' || f === 'peak') {
        applyWatchFilter();
      }
    });
    grid.addEventListener('click', function (e) {
      var card = e.target.closest('.wcard');
      if (!card) return;
      var act = e.target.closest('[data-act]');
      if (!act) return;
      var item = findWatch(card.dataset.code);
      if (!item) return;
      if (act.dataset.act === 'toggle') {
        setCardOpen(card, !card.classList.contains('is-open'));
        return;
      }
      if (act.dataset.act === 'type') {
        item.eventType = act.dataset.v;
        $$('.seg button', card).forEach(function (b) { b.classList.toggle('on', b.dataset.v === item.eventType); });
        saveNow(); updateWatchOutputs(card);
      } else if (act.dataset.act === 'del') {
        confirmDialog({
          title: '종목 삭제',
          body: '<b>' + esc(item.code) + ' ' + esc(item.name) + '</b> 카드를 와치리스트에서 삭제할까요? 입력한 가격·필터도 함께 사라집니다.',
          okLabel: '삭제'
        }).then(function (ok) {
          if (!ok) return;
          state.watchlist = state.watchlist.filter(function (w) { return w.code !== item.code; });
          delete watchUI.open[item.code];
          if (state.calc.ticker === item.code) {
            var first = state.watchlist[0];
            state.calc.ticker = first ? first.code : null;
            state.calc.peak = (first && first.peak !== null) ? first.peak : null;
          }
          saveNow(); renderWatchlist(); syncCalcInputs(); renderCalc();
          showToast('종목을 삭제했어요');
        });
      } else if (act.dataset.act === 'kelly') {
        var bt = aiBtOf(item.code);
        if (!bt || parseNum(bt.win_rate_shrunk) === null) return;
        var wr = Math.round(Number(bt.win_rate_shrunk) * 10) / 10;
        state.kelly.winRatePct = wr;
        state.kelly.avgWinPct = 30;
        state.kelly.avgLossPct = 15;
        state.kelly.source = { code: item.code, label: item.code + ' 5Y 보정 승률', winRate: wr, n: bt.n_events, at: nowISO() };
        saveNow();
        syncKellyInputs();
        renderKelly();
        flashKelly();
        showToast(item.code + ' 5Y 보정 승률 ' + fmt(wr, 1) + '% 적용 → 켈리 계산 갱신' + (bt.low_sample ? ' (표본 적음 주의)' : ''));
      } else if (act.dataset.act === 'calc') {
        state.calc.ticker = item.code;
        state.calc.peak = item.peak;
        saveNow(); syncCalcInputs(); renderCalc();
        if (window.matchMedia('(max-width: 1180px)').matches) {
          $('#calcCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
          $('#calcPeak').focus({ preventScroll: true });
        }
      }
    });

    // add ticker
    $('#addForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var code = ($('#addCode').value || '').trim().toUpperCase();
      var name = ($('#addName').value || '').trim();
      if (!/^[A-Z0-9.\-]{1,12}$/.test(code)) { showToast('종목 코드를 영문·숫자로 입력하세요 (예: MSFT, 035420)', 'err'); return; }
      if (state.watchlist.some(function (w) { return w.code === code; })) { showToast('이미 와치리스트에 있는 종목이에요', 'err'); return; }
      var currency = /^\d{6}$/.test(code) ? 'KRW' : 'USD';
      state.watchlist.push({
        code: code, name: name || code, market: currency === 'KRW' ? 'KRX' : '', currency: currency,
        price: null, peak: null, priceAsOf: null, priceSource: null, eventType: 'review', filters: [false, false, false], editedAt: null
      });
      if (!state.calc.ticker) { state.calc.ticker = code; state.calc.peak = null; }
      watchUI.filter = 'all';
      watchUI.sector = 'all';
      watchUI.trend = 'all';
      watchUI.open[code] = true;
      saveNow();
      $('#addCode').value = ''; $('#addName').value = '';
      renderWatchlist(); syncCalcInputs(); renderCalc();
      showToast(code + ' 추가 — 가격을 입력하면 낙폭이 계산돼요');
    });

    // calculator
    $('#calcTicker').addEventListener('change', function (e) {
      state.calc.ticker = e.target.value || null;
      var item = findWatch(state.calc.ticker);
      state.calc.peak = item ? item.peak : null;
      saveNow(); syncCalcInputs(); renderCalc();
    });
    $('#calcPeak').addEventListener('input', function (e) {
      state.calc.peak = parseNum(e.target.value);
      saveNow(); renderCalc();
    });
    $('#calcCap').addEventListener('input', function (e) {
      var v = parseNum(e.target.value);
      state.calc.capPct = clamp(v === null ? 0 : v, 0, 80);
      saveNow(); renderCalc();
    });
    $('#calcBudget').addEventListener('input', function (e) {
      var raw = e.target.value.replace(/[^\d]/g, '');
      var n = raw === '' ? 0 : Math.min(Number(raw), 1e12);
      state.calc.budget = n;
      e.target.value = raw === '' ? '' : fmtInt(n);
      saveNow(); renderCalc();
    });

    // journal
    $('#btnNewTrade').addEventListener('click', function () { openTradeModal(null); });
    $('#journalList').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var cardEl = btn.closest('.jcard');
      if (!cardEl) return;
      var entry = state.journal.filter(function (x) { return x.id === cardEl.dataset.id; })[0];
      if (!entry) return;
      if (btn.dataset.act === 'edit') openTradeModal(entry);
      else if (btn.dataset.act === 'close') openTradeModal(entry, { focus: '#f-status' });
      else if (btn.dataset.act === 'del') {
        confirmDialog({
          title: '매매 기록 삭제',
          body: '<b>ROUND #' + entry.round + ' · ' + esc(entry.ticker) + '</b> 기록을 삭제할까요?',
          okLabel: '삭제'
        }).then(function (ok) {
          if (!ok) return;
          state.journal = state.journal.filter(function (x) { return x.id !== entry.id; });
          saveNow(); renderJournal(); showToast('매매 기록을 삭제했어요');
        });
      }
    });

    // compounding sim target
    $('#simTarget').addEventListener('input', function (e) {
      var raw = e.target.value.replace(/[^\d]/g, '');
      var n = raw === '' ? 0 : Math.min(Number(raw), 1e12);
      state.experiment.simTarget = n;
      e.target.value = raw === '' ? '' : fmtInt(n);
      saveNow(); renderLadder();
    });

    // track record
    var trows = $('#trackRows');
    trows.addEventListener('input', function (e) {
      var el = e.target;
      if (!el.dataset.tf) return;
      var row = el.closest('.trow');
      if (!row) return;
      var idx = Number(row.dataset.idx);
      var t = state.trackRecord[idx];
      if (!t) return;
      var f = el.dataset.tf;
      if (f === 'year') { t.year = Math.round(parseNum(el.value) || 0); }
      else if (f === 'start' || f === 'end') {
        var raw = el.value.replace(/[^\d]/g, '');
        t[f] = raw === '' ? 0 : Math.min(Number(raw), 1e15);
        el.value = raw === '' ? '' : fmtInt(t[f]);
      } else if (f === 'note') { t.note = el.value; }
      saveNow();
      var pctEl = $('[data-out="tpct"]', row);
      if (pctEl) {
        pctEl.textContent = trackPctText(t);
        pctEl.classList.toggle('down', t.end < t.start);
      }
      updateTrackSummary(); renderHero();
    });
    function addTrackRecord() {
      var recs = state.trackRecord.slice().sort(function (a, b) { return a.year - b.year; });
      var last = recs[recs.length - 1];
      var base = last ? last.end : state.experiment.seed;
      var year = last ? last.year + 1 : new Date().getFullYear();
      state.trackRecord.push({ year: year, start: base, end: base, note: '' });
      saveNow(); renderTrackRows(); renderHero();
      var rows = $$('#trackRows .trow:not(.thead)');
      var lastRow = rows[rows.length - 1];
      if (lastRow) { var yEl = $('[data-tf="year"]', lastRow); if (yEl) yEl.focus(); }
    }
    trows.addEventListener('click', function (e) {
      if (e.target.closest('[data-act="add-first"]')) { addTrackRecord(); return; }
      var btn = e.target.closest('[data-act="del"]');
      if (!btn) return;
      var row = btn.closest('.trow');
      if (!row) return;
      var idx = Number(row.dataset.idx);
      var t = state.trackRecord[idx];
      if (!t) return;
      confirmDialog({
        title: '전적 기록 삭제',
        body: '<b>' + esc(t.year) + '</b> 연도 실적 기록을 삭제할까요?',
        okLabel: '삭제'
      }).then(function (ok) {
        if (!ok) return;
        state.trackRecord.splice(idx, 1);
        saveNow(); renderTrackRows(); renderHero(); showToast('전적 기록을 삭제했어요');
      });
    });
    $('#btnAddYear').addEventListener('click', addTrackRecord);

    // file import / snapshot files
    $('#fileImport').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) importFromFile(f);
      e.target.value = '';
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeModal();
    });
  }

  /* ─────────────────────────── render all ─────────────────────────── */
  function renderAll(syncAll) {
    renderHero();
    renderCrisis(!!syncAll);
    renderWatchlist();
    syncCalcInputs();
    renderCalc();
    if (syncAll) syncKellyInputs();
    renderKelly();
    renderJournal();
    renderTrackRows();
    renderLadder();
    updateBackupMeta();
  }

  function applyBrand() {
    document.title = CFG.name + ' · ' + CFG.subtitle;
    $('#brandName').textContent = CFG.name;
    $('#brandMark').textContent = CFG.mark;
    $('#brandSub').textContent = CFG.subtitle + ' · ' + CFG.tagline;
  }

  function init() {
    applyBrand();
    state = loadState();
    buildCrisisInputs();
    renderFormulaBody();
    bindEvents();
    renderAll(true);
    var h = (location.hash || '').replace('#', '');
    setTab(TABS.indexOf(h) >= 0 ? h : 'dip', { hash: false, noScroll: true });
    autoLoadSnapshot();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  /* test / debug hook (read-only helpers) */
  window.HAN_HUB_INTERNALS = {
    get state() { return state; },
    get watchUI() { return watchUI; },
    crisisCompute: crisisCompute,
    calcLadder: calcLadder,
    kellyCalc: kellyCalc,
    KELLY_MODES: KELLY_MODES,
    swingsNeeded: swingsNeeded,
    stageOf: stageOf,
    drawdownOf: drawdownOf,
    signalOf: signalOf,
    hydrate: hydrate,
    freshState: freshState,
    applySnapshotJson: applySnapshotJson,
    applyWatchlistSnapshot: applyWatchlistSnapshot,
    tryAutoApplySnapshot: tryAutoApplySnapshot,
    autoLoadSnapshot: autoLoadSnapshot,
    applyAiFromSnapshot: applyAiFromSnapshot,
    aiBtOf: aiBtOf,
    aiNewsOf: aiNewsOf,
    focusCode: focusCode,
    matchesWatchFilter: matchesWatchFilter,
    matchesSectorFilter: matchesSectorFilter,
    matchesTrendFilter: matchesTrendFilter,
    watchFilterCounts: watchFilterCounts,
    KEY: KEY
  };
})();
