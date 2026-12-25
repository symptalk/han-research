/* =====================================================================
 * HAN RESEARCH · 이벤트 드리븐 실험실 — v2 데이터 시드
 * · v2: AI 백테스트(실측 승률) · AI 뉴스 3줄 필터 초안은 snapshot.json(ai_backtest / ai_news)에서 자동 로드됩니다.
 * ---------------------------------------------------------------------
 * · 허브 이름 변경: 아래 config의 name / mark / subtitle 세 줄만 바꾸면 됩니다.
 * · 시세·지표는 매일 07:00 KST GitHub Actions가 snapshot.json을 자동 갱신하며,
 *   페이지를 열면 더 새로운 snapshot.json이 자동으로 반영됩니다. 이 파일은 최초 기준값입니다.
 *   (직접 입력 / JSON 가져오기 / USD·KRW 온라인 조회도 그대로 지원)
 * · 매매 일지(journal)는 시드를 넣지 않습니다 — 가짜 매매 기록 금지.
 * ===================================================================== */
window.HAN_HUB_DATA = {
  config: {
    name: "HAN RESEARCH",
    mark: "HR",
    subtitle: "이벤트 드리븐 실험실",
    tagline: "브라우저 로컬 저장",
    version: "v2.0",
    storageKey: "han_invest_hub_v1"
  },

  /* 실험 계좌(40만 원) 기본값 */
  experiment: {
    seed: 400000,
    simTarget: 800000
  },

  /* ------------------------------------------------------------------
   * Module 3 · 경제위기 1000점 레이더 (출격 타이밍 계기판)
   * 기준 스냅샷: 2026-12-04 14:13:39 KST · 400/1000 (주의)
   *   금리·달러 130 · 나스닥50일선 117 · 원/달러 54 · S&P500낙폭 53 · VIX 46
   * ------------------------------------------------------------------ */
  crisis: {
    snapshot: {
      as_of: "2026-12-04 14:13 KST",
      short: "2026-12-04",
      label: "기준 스냅샷: 2026-12-04 (수동 갱신 가능)",
      source: "CNBC 실시간 시세 기준 · 2026-12-04 14:13:39 KST 저장값",
      values: {
        us10y: 5.07,
        dxy: 105.08,
        ndx_dev: -3.8,
        usdkrw: 1317.53,
        spx_dd: -5.3,
        vix: 18.46
      }
    },
    stages: [
      { key: "calm",    label: "안정", min: 0,   max: 249,  color: "#3DDC97",
        guide: "관찰 위주. 실험 시드 40만 원은 대기 — 기준에 맞는 급락이 나올 때까지 현금 파킹." },
      { key: "caution", label: "주의", min: 250, max: 499,  color: "#F5B73E",
        guide: "선별 장세. 급락 레이더에서 3/3 필터를 통과한 '일시적 악재' 종목만 1차 소액 진입 검토." },
      { key: "warning", label: "경고", min: 500, max: 749,  color: "#F08A4B",
        guide: "분할 매수 본격 구간. 30/30/40 계획대로 1·2차를 집행하고 3차 탄약은 아껴 두세요." },
      { key: "crisis",  label: "위기", min: 750, max: 1000, color: "#F26D6D",
        guide: "공포매수 구간 — 3차까지 분할 집행. 단, 가설이 깨진 종목은 손절선에서 기계적으로 정리." }
    ],
    /* 5개 세부 점수 (각 200점, 합계 1000점). 순서 = 화면 표시 순서 */
    indicators: [
      { id: "rates", name: "금리·달러 압박", max: 200, inputs: ["us10y", "dxy"],
        formula: "10년물 3.50%→0점 · 6.00%→100점 (선형) + 달러인덱스 97→0점 · 109→100점 (선형)" },
      { id: "ndx", name: "나스닥 50일선 괴리", max: 200, inputs: ["ndx_dev"],
        formula: "+5%→0점 · −10%→200점 (선형) = (5 − 괴리%) ÷ 15 × 200" },
      { id: "krw", name: "원/달러", max: 200, inputs: ["usdkrw"],
        formula: "1,250원→0점 · 1,500원→200점 (선형) = (환율 − 1250) ÷ 250 × 200" },
      { id: "spx", name: "S&P500 고점 대비 낙폭", max: 200, inputs: ["spx_dd"],
        formula: "0%→0점 · −20%→200점 (선형) = −낙폭% ÷ 20 × 200" },
      { id: "vix", name: "VIX", max: 200, inputs: ["vix"],
        formula: "12→0점 · 40→200점 (선형) = (VIX − 12) ÷ 28 × 200" }
    ],
    fields: [
      { key: "us10y",   group: "rates", label: "미 10년물 금리",      unit: "%",  step: 0.01 },
      { key: "dxy",     group: "rates", label: "달러인덱스 (DXY)",   unit: "",   step: 0.01 },
      { key: "ndx_dev", group: "ndx",   label: "나스닥 50일선 괴리", unit: "%",  step: 0.1 },
      { key: "usdkrw",  group: "krw",   label: "원/달러 환율",        unit: "원", step: 0.01 },
      { key: "spx_dd",  group: "spx",   label: "S&P500 고점 대비 낙폭", unit: "%", step: 0.1 },
      { key: "vix",     group: "vix",   label: "VIX 공포지수",       unit: "pt", step: 0.01 }
    ]
  },

  /* ------------------------------------------------------------------
   * Module 1 · 우량주 급락 레이더 와치리스트
   * 초기 기준값: 2026-12-24 종가 / 52주 최고 (출처: kerndot.com · KIS 시세 조회값)
   * — 페이지를 열면 snapshot.json 자동 갱신 시세가 매칭 종목에 반영됩니다. 카드에서 직접 수정도 가능.
   * ------------------------------------------------------------------ */
  watchlist: [
    { code: "AAPL",   name: "애플",          market: "NASDAQ", currency: "USD", price: 344.62, peak: 360.83,  priceAsOf: "2026-12-24", priceSource: "kerndot(KIS) 종가·52주 고점" },
    { code: "GOOGL",  name: "알파벳 A",       market: "NASDAQ", currency: "USD", price: 292.23, peak: 407.79,  priceAsOf: "2026-12-24", priceSource: "kerndot(KIS) 종가·52주 고점" },
    { code: "QQQ",    name: "나스닥100 ETF",  market: "NASDAQ", currency: "USD", price: 682.69, peak: 761.53,  priceAsOf: "2026-12-24", priceSource: "kerndot(KIS) 종가·52주 고점" },
    { code: "IVV",    name: "S&P500 ETF",     market: "AMEX",   currency: "USD", price: 742.29, peak: 781.94,  priceAsOf: "2026-12-24", priceSource: "kerndot(KIS) 종가·52주 고점" },
    { code: "SCHD",   name: "미국 배당 ETF",   market: "AMEX",   currency: "USD", price: 34.76,  peak: 36.09,   priceAsOf: "2026-12-24", priceSource: "kerndot(KIS) 종가·52주 고점" },
    { code: "005380", name: "현대차",         market: "KOSPI",  currency: "KRW", price: 326000, peak: 783000, priceAsOf: "2026-12-24", priceSource: "kerndot(KIS) 종가·52주 고점" },
    { code: "000270", name: "기아",           market: "KOSPI",  currency: "KRW", price: 111900, peak: 212500, priceAsOf: "2026-12-24", priceSource: "kerndot(KIS) 종가·52주 고점" }
  ],

  /* 30/30/40 분할 계산기 기본값 (예산 = 실험 시드 40만 원 · 손절 기본값 −15% = 하프 켈리 목표 +30% / 손실 −15% 2:1 R/R) */
  calc: {
    ticker: "AAPL",
    budget: 400000,
    capPct: 15
  },

  /* 켈리 포지션 사이징 기본값 — 기본 모드: 하프 켈리(0.5×), 추후 쿼터 켈리(0.25×) 전환 예정 */
  kelly: {
    winRatePct: 55,
    avgWinPct: 30,
    avgLossPct: 15,
    mode: "half"
  },

  /* 실전 전적 — 기본값 없음 (브라우저에서 직접 추가, JSON 가져오기 가능) */
  trackRecord: [],

  /* 매매 일지 — 사용자가 직접 기록 (시드 없음) */
  journal: []
};
