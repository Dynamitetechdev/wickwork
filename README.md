# Wickwork

Charting, bar replay, backtesting and price alerts, built with Next.js.

    npm install
    npm run dev      # http://localhost:3000
    npm test         # indicator, backtest, replay and alert logic

For the smoothest result use `npm run build && npm start`.

## Data

- Crypto: Binance public market data (spot), streamed live.
- Forex, metals, indices: Capital.com when it is set up (see below), and then nothing comes from Yahoo. Without it they all use Yahoo, as described in the next two points.
- Yahoo is used for US30, US100, US500 and JP225 as futures, because the cash indices only trade a few hours a day. GER40 and UK100 have no free near-24-hour source, so they keep their overnight jumps until Capital.com is set up.
- Yahoo Finance's unofficial chart endpoint, refreshed every 15 seconds. It may be delayed, and history is limited to about 7 days at 1m, 60 days at 5m/15m and 2 years at 1h/4h.

Crypto search covers Binance spot and the perpetuals on Binance, Bybit and KuCoin (`lib/exchanges.ts`). Exchanges refuse servers in some countries, so `vercel.json` runs the site's functions in Frankfurt. Add other symbols in `lib/symbols.ts`. Drawings, alerts and layout are saved in the browser.

## Keys

They follow TradingView. Press `?` in the app for the full list, or `⌘K` to find any tool, indicator, symbol or command by name. On Windows, `⌘` is `Ctrl` and `⌥` is `Alt`.

- Draw: `⌥T` trend line, `⌥H` horizontal, `⌥V` vertical, `⌥C` cross, `⌥F` fib, `⌥⇧R` rectangle. Single letters work too and are in the toolbar tooltips.
- Chart: `←` `→` scroll, `⌘←` `⌘→` further, `⌘↑` `⌘↓` zoom, `⌥G` go to date, `⌥R` reset, `⌥L` log, `⌥P` percent, `⌥I` invert, `⌥S` snapshot, `⌥↩` maximise, `/` indicators, `⌘S` save layout, `.` load layout.
- Replay: `⇧↓` or `Space` play and pause, `⇧→` forward, `⇧←` back.
- Watchlist: `↓` or `Space` next, `↑` or `⇧Space` previous, `⌥W` add the open symbol, `W` show or hide.

All of them are in `lib/keys.ts`, apart from tool shortcuts, which sit with each tool in `lib/tools.ts`.

## Drawing tools

The left toolbar groups the tools; the small arrow beside each button opens the rest of its group. A path takes as many points as you like: finish with a double-click, `Enter` or `Esc`, and take back a point with `⌫`.

`lib/tools.ts` lists every tool, and `shapesOf` in `lib/drawings.ts` describes each one's geometry once, for both painting and clicking. Add a tool in those two places plus an icon.

**Smart money** has ready-made markings in the toolbar and automatic ones from the top bar. Detection (`lib/smc.ts`) reads closed candles only and is tested against looking ahead.

## Working with drawings

Click selects, drag moves, handles reshape. Double-click opens settings (style, coordinates, visibility), or the text of a note. Right-click, or a long press on touch, opens a menu that fits the drawing. `⌘`-click selects several, `⌘`-drag clones, and `⌘`-drag on empty chart draws a selection box. `Shift`-click measures. `Shift` keeps lines level, upright or at 45°, boxes square, and moves straight. `⌘` flips the magnet while a point is being moved, and with the eraser it removes only part of a stroke. `⌘C` / `⌘V` also work across symbols. Arrow keys nudge, ten times as far with `Shift`; left and right step the replay instead while one is running. The Objects tab beside the watchlist lists everything on the chart.

All of this lives in `lib/interaction.ts`. The engine only converts between pixels, times and prices for it.

## Drawing templates

Select a drawing, open **Templates** and name it to save its colour, line, fill and text. While a tool is active, "Draw with" picks the template it uses, and the choice is remembered. Line tools share one set of templates; rectangles, Fibonacci, brush and text have their own. Starter templates are in `lib/styles.ts`.

## Structure

- `lib/engine.ts`: owns the chart, replay, practice trades and drawing gestures, outside React
- `lib/feed.ts`: live prices and history
- `lib/backtest.ts`, `lib/indicators.ts`: pure functions, covered by tests

Chart rendering uses the open-source `lightweight-charts` library (Apache 2.0), which asks for its attribution logo to stay visible.

## Phones

Narrow screens, and phones held sideways, get their own layout (`components/mobile`, `app/mobile.css`) around the same chart engine. Drawings, lists and settings are the same data as the desktop layout.

- Tap to select, hold for a menu, double-tap for settings. Dragging moves a drawing only once it is selected, so panning never shifts a zone by accident.
- With a tool armed, tap to place a point, or drag to aim the crosshair first and then tap.
- Alerts are checked while the app is open. Each can fire once, on every crossing, once per candle, or only when a candle closes past the level, and sounds an alarm until stopped, unless set to ring now and then or once. Alerts that reach a closed app would need a server that watches prices, which this project does not have.

## Capital.com prices

1. Open a **demo** account at Capital.com and turn on two-factor sign-in.
2. In Settings > API integrations, generate a key and give it its own password. Every Capital.com key can place trades, so use a demo account and not a funded one.
3. Copy `.env.example` to `.env.local`, fill it in, and run `npm run check:capital`. It says which symbols were found.
4. For the deployed site, add the same values as environment variables at your host. Anyone who can open the site then sees prices fetched with your key, so check Capital.com's terms or keep the site private.

## The same drawings on two devices

**Settings > Sync my devices** makes a private code. Scan it with a phone and both devices share drawings, alerts, watchlists, templates, layouts and indicators. There are no accounts: whoever has the code has access. It needs a small database:

1. In the Vercel project, open **Storage**, choose **Upstash for Redis** and the free plan, and connect it to the project. That adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
2. Redeploy.

Records are kept per drawing (`lib/syncData.ts`), so changes to different drawings never overwrite each other. For the same drawing, the last change to arrive wins.
