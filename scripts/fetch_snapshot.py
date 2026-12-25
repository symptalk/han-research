#!/usr/bin/env python3
"""HAN RESEARCH · daily market snapshot fetcher (server-free).

Runs inside GitHub Actions (see .github/workflows/update-snapshot.yml) and writes
``snapshot.json`` next to the repository root for the static page to auto-load.

What it produces
----------------
1. ``values`` / ``crisis_score`` — the original 6-field crisis radar (per-field fallback
   to the previous snapshot).
2. ``watchlist`` — 7-sector universe of 43 unique tickers (M7 + PLTR + SPCX watch-only,
   반도체/AI, 금융, 제약, 바이오, 소비재, 산업·에너지, 지수·KR): last close, 52-week high,
   **200-day SMA trend** (``ma200`` / ``above200`` / ``ma200_dev_pct``) and sector tags,
   all from ONE batched ``yfinance.download(..., group_by='ticker', threads=True)`` 5y pull.
3. ``ai_backtest`` — REAL 5-year event-driven mean-reversion backtest per non-watch-only
   ticker (no guessed stats): entry when drawdown from the trailing 252-day high first
   crosses −15% / −20% / −25%, exit at take-profit +30% vs stop-loss −15% (if both hit on
   the same day, counted as a stop-loss — conservative) or a 180-trading-day time stop.
   Win rates are Laplace-smoothed ``(wins+1)/(n+2)`` so tiny samples stay honest, and
   ``low_sample`` flags n < 3. **SPCX (SpaceX, watch-only) is never backtested or scored**
   so it can never leak into buy signals or the EV+ filter.
4. ``ai_backtest_model`` — small pure-Python L2-regularised logistic helper (pooled
   across tickers, features: entry drawdown & 20-day volatility) — a transparency aid,
   never a guarantee.
5. ``ai_news`` — up to 3 recent headlines per ticker (yfinance ``.news`` with Google
   News RSS fallback via stdlib) + a rule-based sentiment/event classifier and a
   3-line filter DRAFT (always labelled as a preliminary, article-based guess).
   A failed/rate-limited ticker is skipped or keeps its previous draft — it never fails
   the run. If ``GEMINI_API_KEY`` is set the draft is optionally refined via Gemini REST.
6. ``spcx_log`` — watch-only SPCX (IPO 2026-06-12) daily time-series log carried inside
   snapshot.json itself (the workflow only auto-commits snapshot.json, so the log lives
   there): one lightweight row per trading date (close, 52w high, drawdown, headlines)
   appended every run so a genuine 5-year dataset accumulates from day one.

Design rules
------------
* No personal data anywhere — only public market numbers, public headlines, source labels.
* Per-field graceful fallback: a failed ticker keeps the previous valid snapshot value.
* Never write NaN / Infinity (json allow_nan=False).
"""
from __future__ import annotations

import json
import math
import os
import re
import statistics
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

KST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "snapshot.json"

SOURCE = "Yahoo Finance (yfinance) · Frankfurter fallback"

# Crisis Radar inputs -> Yahoo Finance symbols (keys match app.js / data.js fields)
CRISIS_TICKERS = {
    "us10y": "^TNX",       # US 10Y Treasury Yield (%)
    "dxy": "DX-Y.NYB",     # US Dollar Index
    "usdkrw": "KRW=X",     # USD/KRW
    "ndx_dev": "^IXIC",    # Nasdaq Composite -> % vs 50-day SMA
    "spx_dd": "^GSPC",     # S&P 500 -> % drawdown from 52-week high
    "vix": "^VIX",         # CBOE Volatility Index
}

# ── 7-sector universe — 43 unique tickers (code, Yahoo symbol, sector id, watch_only) ──
UNIVERSE = [
    # 빅테크 — M7 + 혁신(PLTR) + 관찰 전용 SPCX (SpaceX · IPO 2026-06-12 NASDAQ)
    ("AAPL", "AAPL", "bigtech", False),
    ("MSFT", "MSFT", "bigtech", False),
    ("GOOGL", "GOOGL", "bigtech", False),
    ("AMZN", "AMZN", "bigtech", False),
    ("META", "META", "bigtech", False),
    ("NVDA", "NVDA", "bigtech", False),
    ("TSLA", "TSLA", "bigtech", False),
    ("PLTR", "PLTR", "bigtech", False),
    ("SPCX", "SPCX", "bigtech", True),      # SpaceX — 관찰 전용 (데이터 수집), 매수 신호 제외
    # 반도체/AI
    ("TSM", "TSM", "semi", False),
    ("AVGO", "AVGO", "semi", False),
    ("AMD", "AMD", "semi", False),
    ("ASML", "ASML", "semi", False),
    # 금융
    ("JPM", "JPM", "finance", False),
    ("BRK-B", "BRK-B", "finance", False),
    ("V", "V", "finance", False),
    ("MA", "MA", "finance", False),
    ("GS", "GS", "finance", False),
    # 제약/빅파마
    ("LLY", "LLY", "pharma", False),
    ("NVO", "NVO", "pharma", False),
    ("JNJ", "JNJ", "pharma", False),
    ("ABBV", "ABBV", "pharma", False),
    ("PFE", "PFE", "pharma", False),
    # 바이오/혁신제약
    ("MRNA", "MRNA", "biotech", False),
    ("VRTX", "VRTX", "biotech", False),
    ("REGN", "REGN", "biotech", False),
    ("GILD", "GILD", "biotech", False),
    ("BIIB", "BIIB", "biotech", False),
    # 소비재
    ("COST", "COST", "consumer", False),
    ("WMT", "WMT", "consumer", False),
    ("KO", "KO", "consumer", False),
    ("MCD", "MCD", "consumer", False),
    ("NKE", "NKE", "consumer", False),
    # 산업/에너지
    ("XOM", "XOM", "industrial", False),
    ("CVX", "CVX", "industrial", False),
    ("CAT", "CAT", "industrial", False),
    ("LMT", "LMT", "industrial", False),
    ("GE", "GE", "industrial", False),
    # 지수 · 기존 KR
    ("QQQ", "QQQ", "index", False),
    ("IVV", "IVV", "index", False),
    ("SCHD", "SCHD", "index", False),
    ("005380", "005380.KS", "index", False),   # Hyundai Motor (KOSPI)
    ("000270", "000270.KS", "index", False),   # Kia (KOSPI)
]
SECTORS = [
    ("bigtech", "빅테크"),
    ("semi", "반도체"),
    ("finance", "금융"),
    ("pharma", "제약"),
    ("biotech", "바이오"),
    ("consumer", "소비재"),
    ("industrial", "산업·에너지"),
    ("index", "지수·KR"),
]

# Watchlist code -> Yahoo Finance symbol (ordered)
WATCH_TICKERS = {code: symbol for code, symbol, _sector, _wo in UNIVERSE}
WATCH_SECTOR = {code: sector for code, _symbol, sector, _wo in UNIVERSE}
WATCH_ONLY = {code for code, _symbol, _sector, wo in UNIVERSE if wo}
KRW_CODES = {"005380", "000270"}
MA200_WINDOW = 200
NEWS_LIMIT = 3

SPCX_CODE = "SPCX"
SPCX_IPO_DATE = "2026-06-12"
SPCX_TARGET_YEARS = 5
SPCX_LOG_MAX_HEADLINES = 3

# News search seeds (fallback Google News RSS queries) — default is "{code} stock"
NEWS_NAME = {
    "AAPL": "Apple stock", "MSFT": "Microsoft stock", "GOOGL": "Alphabet Google stock",
    "AMZN": "Amazon stock", "META": "Meta Platforms stock", "NVDA": "Nvidia stock",
    "TSLA": "Tesla stock", "PLTR": "Palantir stock", "SPCX": "SpaceX SPCX stock",
    "TSM": "TSMC stock", "AVGO": "Broadcom stock", "AMD": "AMD stock", "ASML": "ASML stock",
    "JPM": "JPMorgan stock", "BRK-B": "Berkshire Hathaway stock", "V": "Visa stock",
    "MA": "Mastercard stock", "GS": "Goldman Sachs stock",
    "LLY": "Eli Lilly stock", "NVO": "Novo Nordisk stock", "JNJ": "Johnson & Johnson stock",
    "ABBV": "AbbVie stock", "PFE": "Pfizer stock",
    "MRNA": "Moderna stock", "VRTX": "Vertex Pharmaceuticals stock", "REGN": "Regeneron stock",
    "GILD": "Gilead Sciences stock", "BIIB": "Biogen stock",
    "COST": "Costco stock", "WMT": "Walmart stock", "KO": "Coca-Cola stock",
    "MCD": "McDonald's stock", "NKE": "Nike stock",
    "XOM": "Exxon Mobil stock", "CVX": "Chevron stock", "CAT": "Caterpillar stock",
    "LMT": "Lockheed Martin stock", "GE": "GE Aerospace stock",
    "QQQ": "Invesco QQQ ETF", "IVV": "iShares Core S&P 500 ETF", "SCHD": "Schwab US Dividend Equity ETF",
}
NEWS_QUERY = {
    code: ("en-US", "US", "US:en", query) for code, query in NEWS_NAME.items()
}
NEWS_QUERY["005380"] = ("ko", "KR", "KR:ko", "현대차 주식")
NEWS_QUERY["000270"] = ("ko", "KR", "KR:ko", "기아 주식")

FRANKFURTER_URL = "https://api.frankfurter.dev/v1/latest?base=USD&symbols=KRW"

# Sanity bounds — obviously broken quotes are treated as a failed fetch.
BOUNDS = {
    "us10y": (0.1, 25.0),
    "dxy": (50.0, 200.0),
    "usdkrw": (500.0, 3000.0),
    "ndx_dev": (-80.0, 80.0),
    "spx_dd": (-95.0, 5.0),
    "vix": (1.0, 150.0),
}

RETRIES = 3

# Backtest rule constants (match the UI copy)
ENTRY_THRESHOLDS = (15, 20, 25)      # % drawdown buckets
TAKE_PROFIT_PCT = 30.0               # +30%
STOP_LOSS_PCT = -15.0                # −15%
MAX_HOLD_DAYS = 180                  # trading days
HIGH_LOOKBACK = 252                  # 52-week trailing high window
RTOL = 1e-9


def log(msg: str) -> None:
    print(msg, flush=True)


def finite(x: Any) -> bool:
    return isinstance(x, (int, float)) and math.isfinite(x)


def round_or_none(x: Optional[float], ndigits: int) -> Optional[float]:
    if x is None or not finite(x):
        return None
    return round(float(x), ndigits)


def in_bounds(key: str, value: Optional[float]) -> bool:
    if value is None:
        return False
    lo, hi = BOUNDS[key]
    return lo <= value <= hi


def fetch_history(symbol: str, period: str = "1y"):
    """Return a daily OHLCV DataFrame for *symbol*, with retries/backoff."""
    import yfinance as yf  # imported lazily so --help/typos fail fast without it

    err: Optional[str] = None
    for attempt in range(1, RETRIES + 1):
        try:
            df = yf.Ticker(symbol).history(
                period=period, interval="1d", auto_adjust=False,
                keepna=False, timeout=20,
            )
            if df is not None and len(df) and "Close" in df.columns:
                if df["Close"].dropna().shape[0] > 0:
                    return df
                err = "no valid closes"
            else:
                err = "empty history"
        except Exception as exc:  # network / parse / rate-limit errors
            err = f"{type(exc).__name__}: {exc}"
        if attempt < RETRIES:
            time.sleep(2 * attempt)
    print(f"[warn] yfinance {symbol} failed after {RETRIES} tries: {err}", file=sys.stderr)
    return None


def _extract_symbol_frame(df, symbol: str):
    """Slice one symbol's OHLCV frame out of a ``yfinance.download(group_by='ticker')`` result."""
    try:
        if getattr(df.columns, "nlevels", 1) > 1:
            if symbol in set(df.columns.get_level_values(0)):
                sub = df[symbol]
            elif symbol in set(df.columns.get_level_values(1)):
                sub = df.xs(symbol, axis=1, level=1)
            else:
                return None
        else:
            sub = df
        if sub is None or len(sub) == 0 or "Close" not in getattr(sub, "columns", []):
            return None
        if sub["Close"].dropna().shape[0] == 0:
            return None
        return sub
    except Exception:
        return None


def fetch_batch(symbols, period: str = "5y") -> dict:
    """ONE batched ``yfinance.download(..., group_by='ticker', threads=True)`` 5y pull.

    Returns {symbol: daily OHLC DataFrame}. Symbols missing from the batch are retried
    one by one with ``fetch_history`` by the caller (see ``fetch_all_frames``).
    """
    import yfinance as yf  # imported lazily so --help/typos fail fast without it

    syms = list(dict.fromkeys(symbols))
    df = None
    for attempt in range(1, RETRIES + 1):
        try:
            df = yf.download(
                syms, period=period, interval="1d", group_by="ticker",
                threads=True, auto_adjust=False, progress=False, timeout=30,
            )
            if df is not None and len(df):
                break
            print(f"[warn] batch download empty (try {attempt})", file=sys.stderr)
            df = None
        except Exception as exc:
            print(f"[warn] batch download try {attempt}: {type(exc).__name__}: {exc}", file=sys.stderr)
            df = None
        if attempt < RETRIES:
            time.sleep(2 * attempt)
    out: dict = {}
    if df is None or not len(df):
        return out
    for sym in syms:
        sub = _extract_symbol_frame(df, sym)
        if sub is not None:
            out[sym] = sub
    return out


def fetch_all_frames(symbols, period: str = "5y") -> dict:
    """Batch 5y download first, then per-symbol retry only for whatever is missing."""
    t0 = time.time()
    syms = list(dict.fromkeys(symbols))
    frames = fetch_batch(syms, period=period)
    missing = [s for s in syms if s not in frames]
    if missing:
        log(f"[info] batch missing {len(missing)}/{len(syms)} — retrying individually: {', '.join(missing[:15])}")
        for symbol in missing:
            df = fetch_history(symbol, period=period)
            if df is not None:
                frames[symbol] = df
    log(f"[info] yfinance frames {len(frames)}/{len(syms)} in {time.time() - t0:.1f}s")
    return frames


def ma200_stats(df) -> tuple[Optional[float], Optional[bool], Optional[float]]:
    """200-day SMA trend from ACTUAL daily closes.

    Returns (ma200, above200, dev_pct). All None when fewer than 200 closes exist
    (e.g. SPCX listed 2026-06-12).
    """
    if df is None or "Close" not in getattr(df, "columns", []):
        return None, None, None
    closes = df["Close"].dropna()
    if len(closes) < MA200_WINDOW:
        return None, None, None
    last = float(closes.iloc[-1])
    ma = float(closes.tail(MA200_WINDOW).mean())
    if not finite(last) or not finite(ma) or ma <= 0:
        return None, None, None
    return round(ma, 2), bool(last >= ma), round((last / ma - 1.0) * 100.0, 2)


def fetch_frankfurter() -> Optional[tuple[float, str]]:
    """USD/KRW fallback via Frankfurter (ECB daily reference rate)."""
    for attempt in range(1, RETRIES + 1):
        try:
            req = urllib.request.Request(
                FRANKFURTER_URL, headers={"User-Agent": "HAN-RESEARCH-snapshot/1.0"}
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            rate = float(payload["rates"]["KRW"])
            if math.isfinite(rate) and 500 <= rate <= 3000:
                return rate, str(payload.get("date") or "")
        except Exception as exc:
            print(f"[warn] frankfurter try {attempt}: {type(exc).__name__}: {exc}", file=sys.stderr)
            if attempt < RETRIES:
                time.sleep(2 * attempt)
    return None


def last_valid(df) -> Optional[tuple[float, str]]:
    closes = df["Close"].dropna()
    if closes.empty:
        return None
    value = float(closes.iloc[-1])
    if not math.isfinite(value):
        return None
    date = closes.index[-1].strftime("%Y-%m-%d")
    return value, date


def high_52w(df) -> Optional[float]:
    """52-week high from intraday High (falls back to Close), last 252 sessions."""
    highs = df["High"].dropna() if "High" in df.columns else df["Close"].dropna()
    if highs.empty:
        highs = df["Close"].dropna()
    if highs.empty:
        return None
    value = float(highs.tail(252).max())
    return value if math.isfinite(value) else None


def compute_crisis_field(key: str, data: dict):
    """Return (value, date, meta) for a crisis field from already-fetched frames."""
    if key in ("us10y", "dxy", "usdkrw", "vix"):
        df = data.get(CRISIS_TICKERS[key])
        if df is None:
            return None, None, None
        got = last_valid(df)
        if not got:
            return None, None, None
        value, date = got
        ndigits = 2
        return round(value, ndigits), date, None

    if key == "ndx_dev":
        df = data.get(CRISIS_TICKERS[key])
        if df is None:
            return None, None, None
        closes = df["Close"].dropna()
        if len(closes) < 50:
            return None, None, None
        last = float(closes.iloc[-1])
        ma50 = float(closes.tail(50).mean())
        if not ma50:
            return None, None, None
        return round((last / ma50 - 1.0) * 100.0, 2), closes.index[-1].strftime("%Y-%m-%d"), None

    if key == "spx_dd":
        df = data.get(CRISIS_TICKERS[key])
        if df is None:
            return None, None, None
        got = last_valid(df)
        high = high_52w(df)
        if not got or not high:
            return None, None, None
        value, date = got
        return round((value / high - 1.0) * 100.0, 2), date, None

    return None, None, None


def compute_score(values: dict) -> dict:
    """Mirror app.js crisisCompute(): round each sub-score, clamp 0..200, sum."""
    def clamp(x, lo, hi):
        return max(lo, min(hi, x))

    subs = {}
    try:
        subs["rates"] = round(clamp((values["us10y"] - 3.5) / 2.5 * 100, 0, 100)
                              + clamp((values["dxy"] - 97) / 12 * 100, 0, 100))
        subs["ndx"] = round(clamp((5 - values["ndx_dev"]) / 15 * 200, 0, 200))
        subs["krw"] = round(clamp((values["usdkrw"] - 1250) / 250 * 200, 0, 200))
        subs["spx"] = round(clamp(-values["spx_dd"] / 20 * 200, 0, 200))
        subs["vix"] = round(clamp((values["vix"] - 12) / 28 * 200, 0, 200))
    except (KeyError, TypeError):
        return {"total": None, "stage": None, "subs": subs}
    total = max(0, min(1000, sum(subs.values())))
    stage = "위기" if total >= 750 else "경고" if total >= 500 else "주의" if total >= 250 else "안정"
    return {"total": total, "stage": stage, "subs": subs}


# ══════════════════════════════════════════════════════════════════════════
# AI MODULE ① — real 5-year event-driven mean-reversion backtest
# ══════════════════════════════════════════════════════════════════════════

def _clean_series(df):
    """Extract aligned (date, high, low, close) lists, filling missing H/L with close."""
    closes = df["Close"].astype(float)
    highs = df["High"].astype(float) if "High" in df.columns else closes.copy()
    lows = df["Low"].astype(float) if "Low" in df.columns else closes.copy()
    highs = highs.where(highs.notna() & (highs > 0), closes)
    lows = lows.where(lows.notna() & (lows > 0), closes)
    out = []
    for i in range(len(df)):
        c = closes.iloc[i]
        h = highs.iloc[i]
        l = lows.iloc[i]
        if not (finite(c) and finite(h) and finite(l)) or c <= 0:
            continue
        out.append((df.index[i], float(h), float(l), float(c)))
    return out


def _rolling_high(highs: list[float], window: int = HIGH_LOOKBACK) -> list[Optional[float]]:
    """Trailing max of High over the last `window` sessions (including today)."""
    res: list[Optional[float]] = []
    for i in range(len(highs)):
        if i + 1 < window:
            res.append(None)
            continue
        res.append(max(highs[i - window + 1:i + 1]))
    return res


def _vol20(closes: list[float], i: int) -> Optional[float]:
    """Annualised 20-day close-to-close volatility (%) known at close of day i."""
    if i < 20:
        return None
    rets = []
    for k in range(i - 19, i + 1):
        if closes[k - 1] > 0:
            rets.append(closes[k] / closes[k - 1] - 1.0)
    if len(rets) < 10:
        return None
    try:
        sd = statistics.pstdev(rets)
    except Exception:
        return None
    return sd * math.sqrt(252) * 100.0


def backtest_ticker(series: list[tuple], threshold_pct: int) -> dict:
    """Non-overlapping event-driven mean-reversion backtest for one ticker/bucket.

    Rule
    ----
    * Entry: at the close when drawdown from the trailing 252-session High *first*
      crosses ``-threshold_pct`` (re-armed only after drawdown recovers above it).
    * Exit (checked from the next session): stop-loss if daily Low <= entry×0.85,
      take-profit if daily High >= entry×1.30 (if BOTH hit the same day, stop-loss
      wins — conservative), else time stop after 180 trading days at the close.
    """
    highs = [s[1] for s in series]
    lows = [s[2] for s in series]
    closes = [s[3] for s in series]
    dates = [s[0] for s in series]
    roll_hi = _rolling_high(highs, HIGH_LOOKBACK)

    thr = -float(threshold_pct) / 100.0
    tp_mult = 1.0 + TAKE_PROFIT_PCT / 100.0
    sl_mult = 1.0 + STOP_LOSS_PCT / 100.0

    armed = True
    in_pos = False
    entry_idx = 0
    entry_px = 0.0
    entry_dd = None
    entry_vol = None
    open_count = 0
    trades = []

    n = len(series)
    for i in range(n):
        hi = roll_hi[i]
        dd = (closes[i] / hi - 1.0) if hi else None

        if in_pos:
            low = lows[i]
            high = highs[i]
            hold = i - entry_idx
            r = None
            outcome = None
            if hold >= 1:
                if low <= entry_px * sl_mult * (1 + RTOL):
                    r, outcome = STOP_LOSS_PCT, "sl"
                elif high >= entry_px * tp_mult * (1 - RTOL):
                    r, outcome = TAKE_PROFIT_PCT, "tp"
                elif hold >= MAX_HOLD_DAYS:
                    r = (closes[i] / entry_px - 1.0) * 100.0
                    outcome = "timeout"
            if outcome:
                trades.append({
                    "entry_date": dates[entry_idx].strftime("%Y-%m-%d"),
                    "entry_price": round(entry_px, 4),
                    "entry_dd_pct": round(entry_dd, 2) if entry_dd is not None else None,
                    "entry_vol20": round(entry_vol, 2) if entry_vol is not None else None,
                    "exit_date": dates[i].strftime("%Y-%m-%d"),
                    "exit_price": round(closes[i], 4) if outcome == "timeout" else round(
                        entry_px * (sl_mult if outcome == "sl" else tp_mult), 4),
                    "outcome": outcome,
                    "return_pct": round(r, 2),
                    "hold_days": hold,
                })
                in_pos = False
                # stays disarmed until drawdown recovers above the threshold
                armed = False

        if not in_pos and dd is not None:
            if dd > thr:
                armed = True
            elif armed and dd <= thr:
                in_pos = True
                entry_idx = i
                entry_px = closes[i]
                entry_dd = dd * 100.0
                entry_vol = _vol20(closes, i)
                armed = False

    if in_pos:
        open_count = 1

    return _summarize_trades(trades, threshold_pct, open_count)


def _summarize_trades(trades: list[dict], threshold_pct: int, open_count: int = 0) -> dict:
    n = len(trades)
    wins = sum(1 for t in trades if t["return_pct"] > 0)
    losses = n - wins
    tp_hits = sum(1 for t in trades if t["outcome"] == "tp")
    sl_hits = sum(1 for t in trades if t["outcome"] == "sl")
    timeouts = sum(1 for t in trades if t["outcome"] == "timeout")
    wins_list = [t["return_pct"] for t in trades if t["return_pct"] > 0]
    losses_list = [t["return_pct"] for t in trades if t["return_pct"] <= 0]
    returns = [t["return_pct"] for t in trades]
    holds = [t["hold_days"] for t in trades]

    raw = (wins / n * 100.0) if n else None
    shrunk = (wins + 1.0) / (n + 2.0) * 100.0     # Laplace prior 50%, weight 2
    avg_ret = (sum(returns) / n) if n else None
    med_hold = statistics.median(holds) if holds else None
    # EV on the stated rule (+30% / −15%) with the smoothed win probability
    ev = round(shrunk / 100.0 * TAKE_PROFIT_PCT + (1.0 - shrunk / 100.0) * STOP_LOSS_PCT, 2)
    if ev == 0:
        ev = 0.0

    if n == 0:
        note = f"5년 0회 — 표본 없음 (보정 50% 가정)"
    else:
        note = (f"5년 {n}회 중 {wins}승 {losses}패 "
                f"(실측 {raw:.1f}% → 보정 {shrunk:.1f}%)")

    return {
        "threshold_pct": -int(threshold_pct),
        "win_rate": round_or_none(raw, 1),
        "win_rate_shrunk": round(shrunk, 1),
        "n_events": n,
        "wins": wins,
        "losses": losses,
        "timeouts": timeouts,
        "tp_hits": tp_hits,
        "sl_hits": sl_hits,
        "avg_return_pct": round_or_none(avg_ret, 1),
        "avg_win_pct": round_or_none(sum(wins_list) / len(wins_list), 1) if wins_list else None,
        "avg_loss_pct": round_or_none(sum(losses_list) / len(losses_list), 1) if losses_list else None,
        "median_hold_days": round_or_none(med_hold, 0),
        "ev_pct": ev,
        "low_sample": n < 3,
        "open_now": open_count,
        "rule": f"−{int(threshold_pct)}% 진입 · +{int(TAKE_PROFIT_PCT)}%/−{abs(int(STOP_LOSS_PCT))}% · 최대{MAX_HOLD_DAYS}일",
        "window": "5y",
        "sample_note": note,
        "trades": trades,
    }


def _sigmoid(z: float) -> float:
    if z >= 0:
        ez = math.exp(-z)
        return 1.0 / (1.0 + ez)
    ez = math.exp(z)
    return ez / (1.0 + ez)


def _logistic_fit(X: list[list[float]], y: list[int], l2: float = 1.0,
                  lr: float = 0.15, iters: int = 800) -> Optional[dict]:
    """Tiny pure-Python L2-regularised logistic regression via gradient descent."""
    n = len(X)
    if n < 8:
        return None
    d = len(X[0])
    # standardise features
    means = [sum(row[j] for row in X) / n for j in range(d)]
    stds = []
    for j in range(d):
        var = sum((row[j] - means[j]) ** 2 for row in X) / n
        stds.append(math.sqrt(var) if var > 1e-12 else 1.0)
    Z = [[(row[j] - means[j]) / stds[j] for j in range(d)] for row in X]

    w = [0.0] * d
    b = 0.0
    prev_loss = None
    converged = False
    for it in range(iters):
        gw = [0.0] * d
        gb = 0.0
        loss = 0.0
        for row, yi in zip(Z, y):
            z = b + sum(w[j] * row[j] for j in range(d))
            p = _sigmoid(z)
            p = min(max(p, 1e-9), 1 - 1e-9)
            loss += -(yi * math.log(p) + (1 - yi) * math.log(1 - p))
            err = p - yi
            gb += err
            for j in range(d):
                gw[j] += err * row[j]
        loss = loss / n + 0.5 * l2 / n * sum(v * v for v in w)
        gb /= n
        for j in range(d):
            gw[j] = gw[j] / n + l2 / n * w[j]
        b -= lr * gb
        for j in range(d):
            w[j] -= lr * gw[j]
        if prev_loss is not None and abs(prev_loss - loss) < 1e-9:
            converged = True
            break
        prev_loss = loss

    # in-sample accuracy (honest label in output)
    correct = 0
    for row, yi in zip(Z, y):
        p = _sigmoid(b + sum(w[j] * row[j] for j in range(d)))
        correct += int((p >= 0.5) == bool(yi))
    return {
        "w": [round(v, 4) for v in w],
        "b": round(b, 4),
        "means": [round(v, 4) for v in means],
        "stds": [round(v, 4) for v in stds],
        "n_samples": n,
        "base_rate_pct": round(sum(y) / n * 100.0, 1),
        "in_sample_accuracy_pct": round(correct / n * 100.0, 1),
        "converged": converged,
        "l2": l2,
    }


def _logistic_predict(model: dict, dd_pct: float, vol20_pct: float) -> Optional[float]:
    try:
        w = model["w"]
        z = model["b"]
        for j, val in enumerate((dd_pct, vol20_pct)):
            z += w[j] * (val - model["means"][j]) / model["stds"][j]
        return round(_sigmoid(z) * 100.0, 1)
    except Exception:
        return None


def build_backtest(df, current_dd_pct: Optional[float]) -> tuple[Optional[dict], list[dict]]:
    """Compute tier backtests for one ticker. Returns (default-level dict, pooled rows)."""
    series = _clean_series(df)
    if len(series) < HIGH_LOOKBACK + 10:
        return None, []

    tiers: dict[str, dict] = {}
    pooled: list[dict] = []
    for t in ENTRY_THRESHOLDS:
        tiers[str(t)] = backtest_ticker(series, t)
        for tr in tiers[str(t)]["trades"]:
            pooled.append({"y": 1 if tr["return_pct"] > 0 else 0,
                           "dd": tr["entry_dd_pct"], "vol": tr["entry_vol20"]})

    # default bucket = deepest threshold the current drawdown has crossed, else −15%
    dd = current_dd_pct if current_dd_pct is not None else -15.0
    default_t = 15
    for t in ENTRY_THRESHOLDS:
        if dd <= -t:
            default_t = t
    base = dict(tiers[str(default_t)])
    base["default_threshold_pct"] = -int(default_t)
    base["tiers"] = tiers

    # current 20-day vol for the probability helper
    closes = [s[3] for s in series]
    vol_now = _vol20(closes, len(closes) - 1)
    base["current_dd_pct"] = round(dd, 1)
    base["current_vol20"] = round(vol_now, 1) if vol_now is not None else None
    return base, pooled


# ══════════════════════════════════════════════════════════════════════════
# AI MODULE ② — news collector + rule-based 3-line filter draft
# ══════════════════════════════════════════════════════════════════════════

STRUCTURAL_KW = [
    "bankruptcy", "chapter 11", "chapter 7", "insolvency", "delisting", "delist",
    "accounting fraud", "accounting scandal", "restatement", "falsified",
    "dividend cut", "cuts dividend", "cut its dividend", "suspend dividend", "dividend suspended",
    "demand collapse", "structural decline", "secular decline", "obsolete",
    "market share loss", "losing market share", "share loss", "going concern",
    "defaults on debt", "debt default", "파산", "상장폐지", "분식회계", "회계부정", "횡령",
    "배당 중단", "배당 삭감", "배당 축소", "구조적", "수요 붕괴", "경쟁력 상실",
    "시장점유율 하락", "존속 능력", "법정관리", "부도",
]
TEMPORARY_KW = [
    "lawsuit", "sued", "fine", "fined", "penalty", "recall", "recalls",
    "guidance cut", "cuts guidance", "guidance miss", "misses estimates", "missed estimates",
    "earnings miss", "consensus miss", "tariff", "tariffs", "trade war", "strike", "walkout",
    "fx headwind", "currency headwind", "foreign exchange", "one-time", "one off",
    "impairment", "write-down", "writedown", "restructuring", "layoffs", "job cuts",
    "delay", "delayed", "shortage", "supply chain", "probe", "investigation", "antitrust",
    "regulator", "regulators", "cyberattack", "breach", "hack", "weather",
    "소송", "벌금", "과징금", "리콜", "실적 부진", "어닝 쇼크", "가이던스 하향",
    "관세", "파업", "환율", "일회성", "일시적", "구조조정", "감원", "지연",
    "공급망", "조사", "규제", "화재", "자연재해", "리콜",
]
_STRUCT_RE = re.compile("|".join(re.escape(k) for k in STRUCTURAL_KW), re.IGNORECASE)
_TEMP_RE = re.compile("|".join(re.escape(k) for k in TEMPORARY_KW), re.IGNORECASE)


def classify_headline(text: str) -> tuple[str, list[str]]:
    """Rule-based tag: structural > temporary > neutral. Returns (tag, matched keywords)."""
    s = _STRUCT_RE.findall(text or "")
    t = _TEMP_RE.findall(text or "")
    matched: list[str] = []
    seen = set()
    for m in s + t:
        k = m.lower()
        if k not in seen:
            seen.add(k)
            matched.append(k)
    if s:
        return "structural", matched
    if t:
        return "temporary", matched
    return "neutral", []


def _parse_news_date(raw: Any) -> Optional[str]:
    if raw is None:
        return None
    if isinstance(raw, (int, float)) and finite(raw):
        try:
            return datetime.fromtimestamp(float(raw), tz=timezone.utc).strftime("%Y-%m-%d")
        except Exception:
            return None
    s = str(raw).strip()
    if not s:
        return None
    m = re.match(r"^(\d{4}-\d{2}-\d{2})", s)
    if m:
        return m.group(1)
    try:
        from email.utils import parsedate_to_datetime
        dt = parsedate_to_datetime(s)
        return dt.strftime("%Y-%m-%d")
    except Exception:
        return None


def news_from_yfinance(symbol: str, limit: int = 5) -> list[dict]:
    """Recent headlines from yfinance Ticker.news (handles both old & new shapes)."""
    try:
        import yfinance as yf
        raw = yf.Ticker(symbol).news or []
    except Exception as exc:
        print(f"[warn] yfinance news {symbol}: {type(exc).__name__}: {exc}", file=sys.stderr)
        return []
    out = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        c = item.get("content") if isinstance(item.get("content"), dict) else {}
        title = c.get("title") or item.get("title")
        if not title:
            continue
        prov = c.get("provider") if isinstance(c.get("provider"), dict) else {}
        publisher = prov.get("displayName") or item.get("publisher") or ""
        url = ""
        cu = c.get("canonicalUrl")
        if isinstance(cu, dict):
            url = cu.get("url") or ""
        if not url and isinstance(c.get("clickThroughUrl"), dict):
            url = c["clickThroughUrl"].get("url") or ""
        if not url:
            url = item.get("link") or ""
        date = _parse_news_date(c.get("pubDate") or c.get("displayTime") or item.get("providerPublishTime"))
        out.append({"title": str(title).strip(), "publisher": str(publisher).strip(),
                    "date": date, "url": str(url).strip(), "source": "yfinance"})
    out.sort(key=lambda x: x.get("date") or "", reverse=True)
    return out[:limit]


def news_from_google_rss(code: str, limit: int = 5) -> list[dict]:
    """Fallback: Google News RSS (stdlib only, short timeout)."""
    hl, gl, ceid, query = NEWS_QUERY.get(code, ("en-US", "US", "US:en", f"{code} stock"))
    url = "https://news.google.com/rss/search?" + urllib.parse.urlencode(
        {"q": query, "hl": hl, "gl": gl, "ceid": ceid})
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 HAN-RESEARCH/1.0"})
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = resp.read()
        root = ET.fromstring(data)
    except Exception as exc:
        print(f"[warn] Google News RSS {code}: {type(exc).__name__}: {exc}", file=sys.stderr)
        return []
    out = []
    for it in root.findall(".//item"):
        title = (it.findtext("title") or "").strip()
        link = (it.findtext("link") or "").strip()
        if not title or not link:
            continue
        src = (it.findtext("source") or "").strip()
        publisher = src
        if publisher.startswith("http"):
            try:
                publisher = urllib.parse.urlparse(publisher).netloc.replace("www.", "") or "Google News"
            except Exception:
                publisher = "Google News"
        # Google News titles end with " - Publisher"
        if src and title.endswith(" - " + src):
            title = title[: -len(" - " + src)].strip()
        elif src and " - " in title:
            tail = title.rsplit(" - ", 1)[1].strip()
            if tail and len(tail) < 40 and ("http" not in tail):
                title = title.rsplit(" - ", 1)[0].strip()
        date = _parse_news_date(it.findtext("pubDate"))
        out.append({"title": title, "publisher": publisher or "Google News",
                    "date": date, "url": link, "source": "google-news-rss"})
    out.sort(key=lambda x: x.get("date") or "", reverse=True)
    return out[:limit]


def _dedupe_headlines(items: list[dict], limit: int = 5) -> list[dict]:
    seen = set()
    out = []
    for it in items:
        key = re.sub(r"[^a-z0-9가-힣]", "", (it.get("title") or "").lower())[:60]
        if not key or key in seen:
            continue
        seen.add(key)
        out.append(it)
        if len(out) >= limit:
            break
    return out


def draft_from_headlines(code: str, headlines: list[dict]) -> dict:
    """Rule-based 3-line filter draft. Never pretends to be a human verdict."""
    tagged = []
    counts = {"structural": 0, "temporary": 0, "neutral": 0}
    for h in headlines:
        text = (h.get("title") or "")
        tag, matched = classify_headline(text)
        counts[tag] += 1
        tagged.append({"title": h["title"], "publisher": h.get("publisher") or "",
                       "date": h.get("date"), "url": h.get("url") or "",
                       "tag": tag, "matched": matched[:4]})

    n = len(tagged)
    if counts["structural"] >= 1:
        label = "structural"
        confidence = "medium" if (counts["structural"] >= 2 or counts["structural"] >= counts["temporary"]) else "low"
    elif counts["temporary"] >= 1:
        label = "temporary"
        confidence = "medium" if counts["temporary"] >= 2 else "low"
    else:
        label = "review"
        confidence = "low"

    first_tagged = tagged[0] if tagged else None
    if n == 0:
        summary = "최근 기사를 찾지 못했습니다 — 뉴스 원문을 직접 확인하세요."
    elif label == "structural":
        hit = next((t for t in tagged if t["tag"] == "structural"), first_tagged)
        kw = ", ".join(hit["matched"][:2]) if hit and hit["matched"] else "구조적 키워드"
        summary = f"구조적 훼손 키워드({kw}) 감지 — \"{hit['title'][:80]}\" ({hit['publisher']}, {hit.get('date') or '날짜 미상'})"
    elif label == "temporary":
        hit = next((t for t in tagged if t["tag"] == "temporary"), first_tagged)
        kw = ", ".join(hit["matched"][:2]) if hit and hit["matched"] else "일시적 키워드"
        summary = f"일시적 이벤트 키워드({kw}) 감지 — \"{hit['title'][:80]}\" ({hit['publisher']}, {hit.get('date') or '날짜 미상'})"
    else:
        summary = f"최근 기사 {n}건에서 구조적·일시적 키워드 미감지 — \"{first_tagged['title'][:80]}\" ({first_tagged['publisher']}, {first_tagged.get('date') or '날짜 미상'})"

    if label == "structural":
        lines = {
            "business_intact": "구조적 훼손 키워드 감지 — 본업 지속성 확인 필요 (기사 기반 예비 추정)",
            "cause_temporary": "일시적 이벤트로 보기 어려운 키워드 — 원인·지속성 점검 (기사 기반 예비 추정)",
            "balance_sheet_ok": "재무제표는 이 수집기가 보지 않음 — 현금흐름·영업이익률 직접 확인",
        }
    elif label == "temporary":
        lines = {
            "business_intact": "기사상 구조적 훼손 키워드 없음 — 본업 지속 여부는 공시로 확인 (기사 기반 예비 추정)",
            "cause_temporary": "일시적 이벤트 키워드 감지 — 해소 여부 추적 필요 (기사 기반 예비 추정)",
            "balance_sheet_ok": "재무제표는 이 수집기가 보지 않음 — 현금흐름·영업이익률 직접 확인",
        }
    else:
        lines = {
            "business_intact": "기사만으로 판단 불가 — 최근 공시·실적 확인 필요 (기사 기반 예비 추정)",
            "cause_temporary": "악재 원인 미분류 — 기사 원문 확인 필요 (기사 기반 예비 추정)",
            "balance_sheet_ok": "재무제표는 이 수집기가 보지 않음 — 현금흐름·영업이익률 직접 확인",
        }

    return {
        "ai_mode": "rule-based",
        "label": label,
        "confidence": confidence,
        "summary": summary,
        "lines": lines,
        "headlines": tagged,
        "counts": counts,
    }


def refine_with_gemini(code: str, draft: dict) -> Optional[dict]:
    """Optional Gemini REST refinement. Returns refined draft or None on any error."""
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        return None
    model = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    heads = "\n".join(
        f"- [{h['tag']}] {h['title']} ({h['publisher']}, {h.get('date') or '?'})"
        for h in draft.get("headlines", [])[:5]
    ) or "- (기사 없음)"
    prompt = (
        "너는 증권 뉴스 헤드라인을 분류하는 보조 도구다. 아래 종목(" + code + ")의 최근 헤드라인만 근거로 "
        "이벤트 드리븐 3줄 진입 필터 초안을 한국어로 다듬어라. 투자 조언은 하지 마라.\n"
        "반드시 JSON만 출력: {\"label\":\"temporary|review|structural\",\"confidence\":\"low|medium\","
        "\"summary\":\"한 줄 요약(실제 헤드라인 근거)\",\"lines\":{\"business_intact\":\"...\","
        "\"cause_temporary\":\"...\",\"balance_sheet_ok\":\"...\"}}\n"
        "규칙: 일시적 이벤트(소송·벌금·리콜·가이던스 하향·관세·파업·환율·실적 쇼크)는 temporary, "
        "구조적 훼손(파산·분식회계·상장폐지·구조적 수요 붕괴·배당 중단·경쟁력 상실)은 structural, "
        "근거가 약하면 review/low. 재무제표 수치는 보지 않았으므로 balance_sheet_ok에는 반드시 확인 필요라고 써라. "
        "각 줄 끝에 (기사 기반 예비 추정)을 붙여라.\n\n헤드라인:\n" + heads
    )
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(key)}"
    body = json.dumps({
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json", "maxOutputTokens": 512},
    }).encode("utf-8")
    try:
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        text = payload["candidates"][0]["content"]["parts"][0]["text"]
        text = re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.MULTILINE).strip()
        obj = json.loads(text)
        label = obj.get("label") if obj.get("label") in ("temporary", "review", "structural") else None
        conf = obj.get("confidence") if obj.get("confidence") in ("low", "medium") else None
        lines = obj.get("lines") if isinstance(obj.get("lines"), dict) else None
        summary = obj.get("summary")
        if not label or not conf or not lines or not summary:
            raise ValueError("missing fields")
        out = dict(draft)
        out["ai_mode"] = "gemini"
        out["gemini_model"] = model
        out["label"] = label
        out["confidence"] = conf
        out["summary"] = str(summary)[:300]
        out["lines"] = {
            "business_intact": str(lines.get("business_intact", ""))[:200],
            "cause_temporary": str(lines.get("cause_temporary", ""))[:200],
            "balance_sheet_ok": str(lines.get("balance_sheet_ok", ""))[:200],
        }
        return out
    except Exception as exc:
        print(f"[warn] gemini refine {code}: {type(exc).__name__}: {exc}", file=sys.stderr)
        return None


# ══════════════════════════════════════════════════════════════════════════
# main
# ══════════════════════════════════════════════════════════════════════════

def load_previous() -> dict:
    try:
        with OUT_PATH.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def build_spcx_log(prev_log: Optional[dict], watch_entry: Optional[dict],
                   headlines: Optional[list], now_kst: datetime) -> dict:
    """Watch-only SPCX daily time-series log, carried inside ``snapshot.json -> spcx_log``.

    One lightweight row per trading date (same-day reruns replace, never duplicate):
    close, 52-week high, drawdown %, 200d MA deviation (None until 200 bars), headlines.
    Old entries are read back from the previous snapshot so the dataset keeps growing.
    """
    entries = prev_log.get("entries") if isinstance(prev_log, dict) and isinstance(prev_log.get("entries"), list) else []
    entries = [e for e in entries if isinstance(e, dict) and isinstance(e.get("date"), str)]
    if isinstance(watch_entry, dict) and watch_entry.get("price") is not None and watch_entry.get("date") \
            and not watch_entry.get("stale"):
        close = watch_entry.get("price")
        hi = watch_entry.get("high52")
        dd = None
        if finite(close) and finite(hi) and float(hi) > 0:
            dd = round((float(close) / float(hi) - 1.0) * 100.0, 2)
        row = {
            "date": str(watch_entry["date"]),
            "close": close,
            "high52": hi,
            "drawdown_pct": dd,
            "ma200_dev_pct": watch_entry.get("ma200_dev_pct"),
            "headlines": [str(h.get("title"))[:140] for h in (headlines or [])
                          if isinstance(h, dict) and h.get("title")][:SPCX_LOG_MAX_HEADLINES],
        }
        entries = [e for e in entries if e.get("date") != row["date"]] + [row]
    entries.sort(key=lambda e: str(e.get("date") or ""))
    return {
        "ticker": SPCX_CODE,
        "name": "SpaceX",
        "exchange": "NASDAQ",
        "ipo_date": SPCX_IPO_DATE,
        "watch_only": True,
        "target_years": SPCX_TARGET_YEARS,
        "note": "관찰 전용 — 매수 신호·유리(EV+) 계산에서 제외. 매일 종가·낙폭·헤드라인 1행씩 누적(같은 날짜는 덮어씀).",
        "source": "Yahoo Finance (yfinance) daily close",
        "updated_at": now_kst.isoformat(timespec="seconds"),
        "days": len(entries),
        "first_date": entries[0]["date"] if entries else None,
        "last_date": entries[-1]["date"] if entries else None,
        "entries": entries,
    }


def main() -> int:
    prev = load_previous()
    prev_values = prev.get("values") if isinstance(prev.get("values"), dict) else {}
    prev_watch = prev.get("watchlist") if isinstance(prev.get("watchlist"), dict) else {}
    prev_bt = prev.get("ai_backtest") if isinstance(prev.get("ai_backtest"), dict) else {}
    prev_news = prev.get("ai_news") if isinstance(prev.get("ai_news"), dict) else {}
    prev_model = prev.get("ai_backtest_model") if isinstance(prev.get("ai_backtest_model"), dict) else None

    # 1) ONE batched 5y yfinance download covers the 6 crisis series + 43 watchlist tickers.
    all_symbols = sorted(set(CRISIS_TICKERS.values()) | set(WATCH_TICKERS.values()))
    frames: dict[str, Any] = fetch_all_frames(all_symbols, period="5y")

    # 2) Crisis values with per-field fallback to the previous snapshot.
    values: dict[str, Optional[float]] = {}
    field_status: dict[str, str] = {}
    field_dates: dict[str, Optional[str]] = {}
    stale_fields: list[str] = []

    for key in CRISIS_TICKERS:
        val, date, _meta = compute_crisis_field(key, frames)
        if not in_bounds(key, val) and key == "usdkrw":
            fb = fetch_frankfurter()
            if fb:
                val, date = round(fb[0], 2), fb[1] or None
                log(f"[info] usdkrw via Frankfurter fallback: {val} ({date})")
        if in_bounds(key, val):
            values[key] = val
            field_status[key] = "live"
            field_dates[key] = date
            continue
        prev_val = prev_values.get(key)
        if isinstance(prev_val, (int, float)) and math.isfinite(prev_val) and in_bounds(key, float(prev_val)):
            values[key] = round(float(prev_val), 4)
            field_status[key] = "stale_kept"
            stale_fields.append(key)
            field_dates[key] = None
            log(f"[warn] {key}: keeping previous value {prev_val}")
        else:
            values[key] = None
            field_status[key] = "missing"
            stale_fields.append(key)
            field_dates[key] = None
            log(f"[warn] {key}: unavailable and no previous value")

    # 3) Watchlist closing prices, 52-week highs, 200-day SMA trend + sector / watch-only tags.
    watchlist: dict[str, dict] = {}
    watch_missing: list[str] = []
    for code, symbol in WATCH_TICKERS.items():
        sector = WATCH_SECTOR.get(code)
        is_watch_only = code in WATCH_ONLY
        df = frames.get(symbol)
        got = last_valid(df) if df is not None else None
        hi = high_52w(df) if df is not None else None
        if got and hi and got[0] > 0 and hi > 0:
            price = round(got[0], 2) if code not in KRW_CODES else round(got[0])
            high = round(hi, 2) if code not in KRW_CODES else round(hi)
            ma200, above200, ma200_dev = ma200_stats(df)
            closes = df["Close"].dropna()
            item: dict[str, Any] = {
                "price": price,
                "high52": high,
                "date": got[1],
                "sector": sector,
                "watchOnly": is_watch_only,
                "ma200": ma200,
                "above200": above200,
                "ma200_dev_pct": ma200_dev,
                "bars": int(len(closes)),
            }
            if is_watch_only:
                item["ipo_date"] = SPCX_IPO_DATE
            watchlist[code] = item
        else:
            prev_item = prev_watch.get(code)
            if isinstance(prev_item, dict) and prev_item.get("price") is not None:
                kept = dict(prev_item)
                kept["sector"] = sector
                kept["watchOnly"] = is_watch_only
                kept["stale"] = True
                watchlist[code] = kept
                watch_missing.append(code)
                log(f"[warn] watch {code}: keeping previous entry")
            else:
                watch_missing.append(code)
                log(f"[warn] watch {code}: unavailable and no previous entry")

    # 4) AI module ① — 5y backtest per ticker. SPCX (watch-only) is NEVER backtested/scored.
    ai_backtest: dict[str, dict] = {}
    pooled_rows: list[dict] = []
    bt_missing: list[str] = []
    for code, symbol in WATCH_TICKERS.items():
        if code in WATCH_ONLY:
            continue
        df = frames.get(symbol)
        result = None
        rows: list[dict] = []
        if df is not None and len(df) > HIGH_LOOKBACK + 10:
            w = watchlist.get(code) or {}
            dd_now = None
            if w.get("price") and w.get("high52"):
                dd_now = (float(w["price"]) / float(w["high52"]) - 1.0) * 100.0
            try:
                result, rows = build_backtest(df, dd_now)
            except Exception as exc:
                print(f"[warn] backtest {code}: {type(exc).__name__}: {exc}", file=sys.stderr)
        if result is not None:
            ai_backtest[code] = result
            pooled_rows.extend(rows)
        elif isinstance(prev_bt.get(code), dict):
            ai_backtest[code] = prev_bt[code]
            bt_missing.append(code)
            log(f"[warn] backtest {code}: keeping previous backtest result")
        else:
            bt_missing.append(code)
            log(f"[warn] backtest {code}: unavailable and no previous result")

    # 5) Pooled logistic helper (transparency aid, not a guarantee).
    X, y = [], []
    for r in pooled_rows:
        if r.get("dd") is None or r.get("vol") is None:
            continue
        X.append([float(r["dd"]), float(r["vol"])])
        y.append(int(r["y"]))
    model = _logistic_fit(X, y, l2=1.0)
    ai_model: Optional[dict] = None
    if model:
        model["method"] = "pure-Python L2 logistic · pooled(진입 낙폭, 20일 변동성) · 참고용"
        model["features"] = ["entry_dd_pct", "entry_vol20_pct"]
        ai_model = model
        for code, bt in ai_backtest.items():
            if bt.get("current_dd_pct") is not None and bt.get("current_vol20") is not None:
                bt["prob_est"] = _logistic_predict(model, float(bt["current_dd_pct"]), float(bt["current_vol20"]))
            else:
                bt["prob_est"] = None
    elif prev_model:
        ai_model = prev_model

    # 6) AI module ② — news (max 3 headlines/ticker, threaded; any failure is skipped).
    from concurrent.futures import ThreadPoolExecutor, as_completed

    def _fetch_news_items(code: str) -> list[dict]:
        symbol = WATCH_TICKERS[code]
        items: list[dict] = []
        try:
            items = news_from_yfinance(symbol, limit=NEWS_LIMIT)
        except Exception as exc:
            print(f"[warn] news {code}: {type(exc).__name__}: {exc}", file=sys.stderr)
        if not items:
            try:
                items = news_from_google_rss(code, limit=NEWS_LIMIT)
            except Exception as exc:
                print(f"[warn] rss {code}: {type(exc).__name__}: {exc}", file=sys.stderr)
                items = []
        return _dedupe_headlines(items, limit=NEWS_LIMIT)

    codes = list(WATCH_TICKERS.keys())
    fetched: dict[str, list[dict]] = {c: [] for c in codes}
    news_t0 = time.time()
    with ThreadPoolExecutor(max_workers=8) as pool:
        futs = {pool.submit(_fetch_news_items, c): c for c in codes}
        for fut in as_completed(futs):
            c = futs[fut]
            try:
                fetched[c] = fut.result() or []
            except Exception as exc:
                print(f"[warn] news worker {c}: {type(exc).__name__}: {exc}", file=sys.stderr)
                fetched[c] = []
    log(f"[info] news fetched for {sum(1 for c in codes if fetched[c])}/{len(codes)} tickers in {time.time() - news_t0:.1f}s")

    ai_news: dict[str, dict] = {}
    gemini_used = False
    news_missing: list[str] = []
    for code in codes:
        items = fetched.get(code) or []
        if items:
            draft = draft_from_headlines(code, items)
            refined = refine_with_gemini(code, draft)
            if refined:
                draft = refined
                gemini_used = True
            draft["as_of"] = datetime.now(KST).isoformat(timespec="seconds")
            draft["headline_count"] = len(items)
            ai_news[code] = draft
        elif isinstance(prev_news.get(code), dict):
            ai_news[code] = prev_news[code]
            news_missing.append(code)
            log(f"[warn] news {code}: keeping previous news draft")
        else:
            news_missing.append(code)
            log(f"[warn] news {code}: no headlines and no previous draft")

    # 7) SPCX watch-only daily log → snapshot.json -> spcx_log (one row per trading date).
    now_kst = datetime.now(KST)
    prev_spcx = prev.get("spcx_log") if isinstance(prev.get("spcx_log"), dict) else None
    spcx_headlines = (ai_news.get(SPCX_CODE) or {}).get("headlines") or []
    spcx_log = build_spcx_log(prev_spcx, watchlist.get(SPCX_CODE), spcx_headlines, now_kst)
    log(f"[info] spcx log: {spcx_log['days']} day(s) · {spcx_log['first_date']} → {spcx_log['last_date']}")

    as_of = now_kst.isoformat(timespec="seconds")
    snapshot: dict[str, Any] = {
        "as_of": as_of,
        "source": SOURCE,
        "values": values,
        "watchlist": watchlist,
        "field_status": field_status,
        "stale_fields": stale_fields,
        "field_dates": field_dates,
        "crisis_score": compute_score(values),
        "ai_meta": {
            "generated_at": as_of,
            "backtest_window": "5y",
            "backtest_rule": f"−15/−20/−25% 진입 · +{int(TAKE_PROFIT_PCT)}%/−{abs(int(STOP_LOSS_PCT))}% · 최대{MAX_HOLD_DAYS}일 · 동시터치 시 손절 처리",
            "smoothed_win_rate": "(wins+1)/(n+2) · Laplace prior 50%",
            "news_mode": "gemini" if gemini_used else "rule-based",
            "gemini_enabled": bool(os.environ.get("GEMINI_API_KEY", "").strip()),
            "model_samples": len(y),
            "watch_count": len(WATCH_TICKERS),
            "watch_only": sorted(WATCH_ONLY),
            "ma200_window": MA200_WINDOW,
            "news_limit": NEWS_LIMIT,
            "missing_watch": watch_missing,
            "missing_backtest": bt_missing,
            "missing_news": news_missing,
        },
        "spcx_log": spcx_log,
        "ai_backtest_model": ai_model,
        "ai_backtest": ai_backtest,
        "ai_news": ai_news,
    }

    OUT_PATH.write_text(
        json.dumps(snapshot, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    log(json.dumps({k: v for k, v in snapshot.items()
                    if not k.startswith("ai_") and k not in ("watchlist", "spcx_log")},
                   ensure_ascii=False, indent=2))
    log(f"[watchlist] {len(watchlist)}/{len(WATCH_TICKERS)} tickers · "
        f"200d above={sum(1 for v in watchlist.values() if v.get('above200') is True)} · "
        f"below={sum(1 for v in watchlist.values() if v.get('above200') is False)} · "
        f"n/a={[c for c, v in watchlist.items() if v.get('above200') is None]}")
    log(f"[ai_backtest] {len(ai_backtest)} tickers scanned · SPCX excluded (watch-only)")
    for code, bt in ai_backtest.items():
        log(f"[ai_backtest] {code}: {bt.get('sample_note')} · avg {bt.get('avg_return_pct')}% · "
            f"ev {bt.get('ev_pct')}% · bucket {bt.get('default_threshold_pct')}%")
    for code, nw in ai_news.items():
        log(f"[ai_news] {code}: {nw.get('ai_mode')} / {nw.get('label')} ({nw.get('confidence')}) · "
            f"{len(nw.get('headlines') or [])} headlines")
    log(f"[done] wrote {OUT_PATH} as_of={as_of} stale={stale_fields or 'none'}")

    # Exit 0 even with stale fields (the page handles partial data); only a
    # total wipeout (every field missing) is treated as a hard failure.
    if all(v is None for v in values.values()):
        print("[error] all crisis values missing", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
