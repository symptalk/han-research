#!/usr/bin/env python3
"""HAN RESEARCH · daily market snapshot fetcher (server-free).

Runs inside GitHub Actions (see .github/workflows/update-snapshot.yml) and writes
``snapshot.json`` next to the repository root for the static page to auto-load.

Design rules
------------
* Yahoo Finance via ``yfinance`` for every ticker (timeout + retries).
* Per-field graceful fallback: if one ticker/fetch fails, the previous valid value
  from the existing ``snapshot.json`` is kept and that field is marked
  ``"stale_kept"`` in ``field_status`` (never write NaN / null over a good value).
* USD/KRW falls back to Frankfurter (ECB reference rate) when ``KRW=X`` fails.
* No personal data anywhere — only public market numbers and source labels.
"""
from __future__ import annotations

import json
import math
import sys
import time
import urllib.request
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

# Watchlist code -> Yahoo Finance symbol
WATCH_TICKERS = {
    "AAPL": "AAPL",
    "GOOGL": "GOOGL",
    "QQQ": "QQQ",
    "IVV": "IVV",
    "SCHD": "SCHD",
    "005380": "005380.KS",  # Hyundai Motor (KOSPI)
    "000270": "000270.KS",  # Kia (KOSPI)
}
KRW_CODES = {"005380", "000270"}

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


def log(msg: str) -> None:
    print(msg, flush=True)


def round_or_none(x: Optional[float], ndigits: int) -> Optional[float]:
    if x is None or not isinstance(x, (int, float)) or not math.isfinite(x):
        return None
    return round(float(x), ndigits)


def in_bounds(key: str, value: Optional[float]) -> bool:
    if value is None:
        return False
    lo, hi = BOUNDS[key]
    return lo <= value <= hi


def fetch_history(symbol: str):
    """Return a 1y daily OHLCV DataFrame for *symbol*, with retries/backoff."""
    import yfinance as yf  # imported lazily so --help/typos fail fast without it

    err: Optional[str] = None
    for attempt in range(1, RETRIES + 1):
        try:
            df = yf.Ticker(symbol).history(
                period="1y", interval="1d", auto_adjust=False,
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


def load_previous() -> dict:
    try:
        with OUT_PATH.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def main() -> int:
    prev = load_previous()
    prev_values = prev.get("values") if isinstance(prev.get("values"), dict) else {}
    prev_watch = prev.get("watchlist") if isinstance(prev.get("watchlist"), dict) else {}

    # 1) Fetch every Yahoo symbol once (failures become None and are handled per field).
    frames: dict[str, Any] = {}
    for symbol in sorted(set(CRISIS_TICKERS.values()) | set(WATCH_TICKERS.values())):
        frames[symbol] = fetch_history(symbol)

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

    # 3) Watchlist closing prices & 52-week highs.
    watchlist: dict[str, dict] = {}
    for code, symbol in WATCH_TICKERS.items():
        df = frames.get(symbol)
        got = last_valid(df) if df is not None else None
        hi = high_52w(df) if df is not None else None
        if got and hi and got[0] > 0 and hi > 0:
            price = round(got[0], 2) if code not in KRW_CODES else round(got[0])
            high = round(hi, 2) if code not in KRW_CODES else round(hi)
            watchlist[code] = {"price": price, "high52": high, "date": got[1]}
        else:
            prev_item = prev_watch.get(code)
            if isinstance(prev_item, dict) and prev_item.get("price") is not None:
                watchlist[code] = {
                    "price": prev_item.get("price"),
                    "high52": prev_item.get("high52", prev_item.get("peak")),
                    "date": prev_item.get("date") or prev_item.get("priceAsOf"),
                    "stale": True,
                }
                log(f"[warn] watch {code}: keeping previous entry")
            else:
                log(f"[warn] watch {code}: unavailable and no previous entry")

    now_kst = datetime.now(KST)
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
    }

    OUT_PATH.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    log(json.dumps(snapshot, ensure_ascii=False, indent=2))
    log(f"[done] wrote {OUT_PATH} as_of={as_of} stale={stale_fields or 'none'}")

    # Exit 0 even with stale fields (the page handles partial data); only a
    # total wipeout (every field missing) is treated as a hard failure.
    if all(v is None for v in values.values()):
        print("[error] all crisis values missing", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
