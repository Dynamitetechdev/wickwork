# Wickwork

Charting, bar replay, backtesting and price alerts, built with Next.js.

    npm install
    npm run dev      # http://localhost:3000
    npm test         # indicator, backtest, replay and alert logic

For the smoothest result use `npm run build && npm start`.

## Data

- Crypto: Binance public market data (spot), streamed live.
- Forex, metals, indices: Yahoo Finance's unofficial chart endpoint, refreshed every 15 seconds. It may be delayed, and history is limited to about 7 days at 1m, 60 days at 5m/15m and 2 years at 1h/4h.

Add symbols in `lib/symbols.ts`. Drawings, alerts and layout are saved in the browser.

## Keys

`/` symbols, `Space` play/pause replay, `←` `→` step, `⌘Z` undo drawing, `⌫` delete selected, `Esc` cancel. Tool shortcuts are in the toolbar tooltips.

## Structure

- `lib/engine.ts`: owns the chart, replay, practice trades and drawing gestures, outside React
- `lib/feed.ts`: live prices and history
- `lib/backtest.ts`, `lib/indicators.ts`: pure functions, covered by tests

Chart rendering uses the open-source `lightweight-charts` library (Apache 2.0), which asks for its attribution logo to stay visible.
