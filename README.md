# IBKR Realized P&L Dashboard

A local dashboard showing the latest realized P&L for your IBKR account: a
headline total, a cumulative-P&L-over-time chart, and a per-trade
transaction ledger grouped by day.

It reads two sources and works with either one alone:

| Source | Provides | Needs |
|---|---|---|
| **Flex Web Service** | Historical realized P&L per trade | A token + query ID. No install. |
| **IB Gateway** | Today's live realized P&L (`reqPnL`) | IB Gateway running and logged in. |

The position side panel also shows **market breadth** (ABV/50 and ABV/200)
under its QQQ chart. Those strips come from a price file kept by the sibling
`trading-dashboard` project. They're optional: without that file the strips
say so, and everything else works. See
[Market breadth](#market-breadth-abv50-abv200).

IB Gateway needs an interactive login each day, so it is down much of the
time. That is expected: the dashboard falls back to Flex and shows a
"Gateway disconnected" badge rather than failing.

The UI is a SvelteKit app in [frontend/](frontend/), sharing its design
language with the `ui-reference` dashboard.

## Prerequisites

- **[uv](https://docs.astral.sh/uv/)**: installs Python and the backend
  dependencies for you. The project needs Python 3.12 or newer
  (`requires-python` in [pyproject.toml](pyproject.toml)); `uv run` fetches a
  matching interpreter if you don't have one, so there is no manual
  `pip install` or venv step.
- **Node.js 18.13+ and npm**: only for building the UI in
  [frontend/](frontend/) (SvelteKit 2 / Vite 5). Skip it and the server falls
  back to the single-file dashboard.
- **An IBKR account** with a Flex Query and token (setup below). IB Gateway is
  optional.
- **Optional, for the breadth strips:** a checkout of `trading-dashboard` next
  to this one, with its stock data downloaded (see
  [Market breadth](#market-breadth-abv50-abv200)).

## Quick start

```bash
cp .env.example .env            # then fill in the values from the setup below

cd frontend && npm install && npm run build && cd ..
uv run uvicorn ibkr_pnl.server:app --port 9001
```

Open <http://localhost:9001>. FastAPI serves both the API and the built UI on
that one port, so there is no CORS setup and nothing else to run.

Skip the `npm` step and it still works — the server falls back to the original
single-file dashboard when `frontend/build/` is absent.

### Developing the frontend

Two processes, with Vite proxying `/api` to the backend so the browser still
sees one origin:

```bash
uv run uvicorn ibkr_pnl.server:app --port 9001   # terminal 1
cd frontend && npm run dev                       # terminal 2
```

Open <http://localhost:5173> for hot reload. Run `npm run build` again when
you want the `:9001` build to pick the changes up.

`frontend/build/` is gitignored, so switching branches does **not** touch it —
the `:9001` server keeps serving whatever was last built, even a page whose
route no longer exists on the branch you're now on. Rebuild after checking
out a different branch:

```bash
cd frontend && rm -rf build .svelte-kit && npm run build
```

## Setup

### 1. Flex Query

Client Portal → **Performance & Reports** → **Flex Queries** → new
**Activity Flex Query**:

- **Section:** Trades. Level of detail: **Execution** only (leave Order and
  Closed Lots off — enabling more than one level emits several rows per
  fill, and each row repeats the same realized P&L).
- **Fields, required for the headline and chart:** Currency, Symbol, Trade
  Date, Realized P/L, IB Commission, Buy/Sell, Quantity.
- **Fields, additionally needed for the transaction ledger:** Date/Time,
  Trade Price, Trade Money, Order Type, Notes/Codes, Exchange, Asset Class.
  Skip these and the ledger still works — those columns just render blank
  for rows missing the field.
- **Field needed to group partial fills:** IB Order ID. Every execution that
  filled the same order shares this value; skip it and the "Group fills"
  toggle has nothing to group by, so each execution stays its own row.
- **Date range:** Year to Date
- **Format:** XML

Save it and note the **Query ID** → `FLEX_QUERY_ID`. If you already created
the query with only the first field set, edit it and add the second set —
no need to start over or change the query ID.

> The ledger fields' underlying XML attribute names (`tradeMoney`,
> `orderType`, etc.) are IBKR's documented names but weren't checked against
> a real export before this was written. After adding them, run `--dump`
> (below) once — if a column comes out blank in the dashboard despite being
> checked in the query, the raw attributes it prints will show the actual
> name so [flex.py](src/ibkr_pnl/sources/flex.py)'s `_first(...)` lookups
> can be corrected.

### 2. Flex token

Client Portal → **Settings** → **Account Settings** → **Flex Web Service** →
create a token → `FLEX_TOKEN`. Note its expiry; when it lapses the dashboard
shows the IBKR error rather than a misleading $0.00.

### 3. IB Gateway (optional — only for today's live figure)

Download the macOS **standalone** build. It bundles its own JRE, so you do
not need to install Java separately. After logging in, Configure → Settings →
API → Settings:

- ✅ Enable ActiveX and Socket Clients
- ✅ **Read-Only API** — leave this on. This app only reads P&L, and it
  removes any possibility of it placing an order.
- ✅ Prepare portfolio PnL data when downloading positions — `reqPnL`
  returns nothing without it
- Trusted IP `127.0.0.1`; port **4001** live / **4002** paper → `IB_PORT`

### 4. `.env` reference

[.env.example](.env.example) is the template. `.env` is gitignored because the
Flex token is a credential. Restart the server after editing it.

| Variable | Default | Needed? | Meaning |
|---|---|---|---|
| `FLEX_TOKEN` | — | **Yes** (for history) | Token from step 2 |
| `FLEX_QUERY_ID` | — | **Yes** (for history) | Query ID from step 1 |
| `FLEX_CACHE_TTL_SECONDS` | `900` | No | How long a Flex statement is cached before refetching. Keep it generous; the token allows 10 requests/minute |
| `FLEX_HISTORY_YEARS` | `5` | No | Prior calendar years offered on the History page. IBKR only keeps about four |
| `IB_HOST` | `127.0.0.1` | No | Where IB Gateway is running |
| `IB_PORT` | `4001` | No | `4001` live, `4002` paper |
| `IB_CLIENT_ID` | `17` | No | API client ID; change it if another client already uses 17 |
| `IB_ACCOUNT` | blank | No | Blank uses the first account Gateway reports |
| `IB_RECONNECT_SECONDS` | `30` | No | Retry interval while Gateway is down |
| `BREADTH_CLOSE_PATH` | `../trading-dashboard/backend/data/stock_close.parquet` | No | Where the stock-close parquet for the breadth strips is. Only needed if trading-dashboard isn't next to this project; use an absolute path |
| `BREADTH_START` | `2019-01-01` | No | First date a breadth reading is calculated for. Earlier closes are still read to warm up the 200-day average |
| `JOURNAL_PATH` | `data/journal.json` | No | Where the journal's tags and notes are saved |

With `FLEX_TOKEN` or `FLEX_QUERY_ID` missing, Flex is treated as not
configured and only the Gateway figure is available.

## How the two sources are combined

`reqPnL`'s `realizedPnL` **resets to zero each trading day**, so it is
*today's* figure, not a running total. Flex covers history but can also pick
up part of today. Adding them double-counts today.

So today comes from exactly one source:

```
history  = Flex trades strictly before today
today    = Gateway realized P&L   (when connected and reporting)
           else Flex trades dated today
           else 0
headline = sum(history) + today
```

The API reports which one it used as `today_source`, and the page shows it.
Selecting a past year sets it to `none`: Gateway reports P&L realized *now*,
which belongs to the current year and would be contamination in a 2024 total.

## Past years

The **History** page downloads prior calendar years. IBKR serves the four
previous years plus the current one, and the saved Flex Query is re-pointed at
each window at request time via the `fd`/`td` parameters — so **one query
covers every year** and nothing needs configuring in Client Portal.

A year is downloaded once and kept. A closed year can never change, so it is
never re-fetched; only the current year keeps a TTL. Once downloaded, a year
appears in the period selector on Overview and Transactions.

Three details that are easy to get wrong:

- **The current year's window ends today, not Dec 31.** IBKR rejects a window
  ending in the future with `error 1001: Statement could not be generated at
  this time`, which reads exactly like throttling and is not.
- **Early January still gets last year.** For a day or more after New Year,
  IBKR answers "year to date" with the whole of last year. Each year's file
  keeps only its own trades, so All doesn't count them twice.
- **Failures back off, doubling.** IBKR answers a burst with error 1001 and
  answers persistence with `error 1025: Too many failed attempts` — a lockout
  that further attempts keep alive. A failed year is therefore left alone for
  90s, then 3min, 6min, and so on up to 30 minutes. Pressing Download always
  tries immediately regardless; only the automatic path backs off.

Downloads run **one at a time** — a year costs up to 6 requests against a
token limited to 10/minute, and takes 10–40s. A second request while one is
running is refused with `{"started": false}` and a message saying which year
holds the slot.

## Daily or weekly charts

The **D / W** switch in the side panel's chart toolbar changes the position's
chart from daily to weekly candles. The QQQ chart and the ABV strips switch
with it, and the choice is remembered for every position. The full page has
the same switch.

- Each weekly candle covers Monday to Friday and is dated by the week's last
  trading day. Each strip shows one reading per week, from the week's last
  close.
- Orders in the same week share one candle, so W3, W4 and W5 show as "W3–5".
  The held band runs from the entry's week to the exit's week.
- The weekly chart opens on a wider window, about half a year on each side of
  the trade (at least a year in all), so the trade sits inside the bigger
  trend. Clicking an order draws its price line but doesn't zoom in.
- EMA 9, EMA 20, MA 50 and MA 200 count weeks on the weekly chart, so MA 200
  needs about four years of prices. The weekly chart therefore fetches about
  five years of history. The entry-line presets read ±2w, ±5w and ±10w.

## Chart background (Index MA Trend)

The QQQ charts (in the side panel, on the full position page, and on the
Positions and Overview pages) tint the days behind the candles with the
**Index MA Trend**: one colour per day, from the close and the four averages
on the chart. It's a port of a TradingView background script.

| Colour | Name | When |
|---|---|---|
| Faint blue | Power trend | Close above EMA 20 and MA 200, with EMA 20 above MA 50 above MA 200 |
| Faint green | Uptrend | Close above EMA 20 and MA 50, and EMA 9 above EMA 20 |
| Blue column | 9/20 cross above MA 50 | EMA 9 crossed above EMA 20 that day, close above MA 50 |
| Green column | 9/20 cross | The same cross before MA 50 exists (the first 50 days of data) |
| Faint red | Below MA 50 | Close under MA 50; beats every other rule |

When two rules match, the later one in that list wins. A day no rule matches
has no colour.

- The **Background** menu in the chart's toolbar picks the background, or
  **None**. The choice is remembered and shared by every chart with the menu.
- The **Index MA Trend ⓘ** chip in the chart's legend opens the key: each
  colour, its rule, and how many of the loaded days it covers.
- Hovering a day names its colour and why, under the legend.
- More backgrounds can join the menu: each is one entry in
  `src/lib/chartBackgrounds.ts`.

### Market Phases

The other choice in the Background menu: a port of the "QQQ market phases"
TradingView script, with its default settings (`src/lib/marketPhases.ts`).
It splits the index into phases, and every day after MA 200 exists gets one.

| Phase | When |
|---|---|
| Strong uptrend | Up move of 10%+ with 85%+ of its closes above EMA 20, ending above MA 200 |
| Uptrend | Up move ending above MA 200 that isn't strong |
| Rally below MA 200 | Up move ending under MA 200 |
| Sideways | Closes within an 8% range for 30+ days, ending within 2% of where they began |
| Pullback | Down move of less than 10% |
| Correction | Down move of 10% to 20% |
| Downtrend | Down move of 20%+ lasting more than 60 days |
| Crash | Down move of 20%+ within 60 days |

- A move of 8% on the closes ends one trend and starts the next. A trend
  under 10 days folds into the move around it, unless it moved 20%.
  Sideways stretches are cut out of the trends they sit in.
- Each phase of 15 days or more carries its name, move and length along the
  bottom of the chart, where there's room on screen for it. Zoom in to see
  the names of the shorter ones.
- The legend chip says which phase the index is in now, and its key starts
  with it, for example "Now: Rally below MA 200, day 23, +12.1%". Hovering a
  day shows its phase, which day of it, and the move since it began.
- The phases are worked out again from the whole history each time, as in
  TradingView, so the latest phase can still change. An uptrend still
  running becomes a pullback once the index falls 8% from its top.
- It always uses daily closes. On the weekly chart each week takes the phase
  of its last day.

## Extended marks (the dots and the C)

The dots and the red **C** arrow above the candles show how far a price has
run above its MA 50, counted in its own normal swings: % above MA 50 ÷ ATR(14)
as a % of price, from each day's high. It's a port of a TradingView script,
colours included, so red is the lowest step, not a warning.

| Mark | When |
|---|---|
| Red dot | 7 to 8× |
| Bright green dot | 8 to 10× |
| Green dot | 10 to 12× |
| Purple dot | 12× or more |
| C with a red arrow | Climax day: 5× or more, closed higher than the day before, and open to close beat the 20-day average range |

- The **Extended** chip in the legend says where the price is now, for example
  "Now 9.4×". Clicking it opens the key: each mark, its rule and how many of
  the loaded days have it.
- Hovering a day shows its figure under the legend. On a QQQ chart with a
  background, that line comes second and only on days with a mark.
- On the weekly chart all of it is worked out on weeks.

### ADR% in the Positions table

**ADR%**, before ABV/50, is the stock's average daily range when you opened
the position: the average of high ÷ low over 20 trading days, less 1, the
same sum as TradingView's ADR% script. It shows on every page that uses the
table.

- It covers the 20 trading days *before* the entry day, the same rule ABV/50
  follows, so it's what you could have known when you bought. TradingView
  counts the day itself too, so its figure for that date can differ a little.
- Hover a cell for the range in dollars a share at your entry price, and the
  ADR% now, up to the last finished trading day.
- Highs and lows come from Yahoo Finance; trading-dashboard's file only has
  closes. One request per stock, newest positions first, so the first look at
  a long history fills in over several seconds. A value never changes later,
  so it's saved to `.cache/adr_entry.json` once the entry is 5 days old, and
  Yahoo isn't asked for it again.
- "—" means there's no value: a carry-in, a currency, a stock with under 20
  days of prices before the entry, or a ticker Yahoo doesn't have any more
  (taken over, delisted or renamed). When Yahoo can't be reached it also
  shows "—", and tries again after 5 minutes.

| Endpoint | Returns |
|---|---|
| `POST /api/adr` with `{items: [{symbol, date}]}` | `{days, values, failed}`: a value or null per item, and the symbols Yahoo couldn't be asked about |
| `GET /api/adr/now?symbol=NET` | `{ok, value, as_of, error}` |

### Extended in the Positions table

**Extended**, after ADR%, is how far the stock had run above its MA 50 when
you opened the position, in its own normal daily swings: the figure, dot and
C its chart shows (see [Extended marks](#extended-marks-the-dots-and-the-c)).

- It's the day *before* the entry day, the same rule ADR% and ABV/50 follow.
  The entry day itself can read much higher, since its figure uses that day's
  high. A stock under its MA 50 says "below MA 50".
- Hover a cell for how far above MA 50 that was, the highest it got from entry
  to exit, and where it is now. The peak uses whole days, so on the exit day it
  can come after you sold.
- Prices, loading and "—" work as for ADR%, except that it needs 50 days of
  prices. A trade's figures are saved to `.cache/extended_entry.json` once it
  has been closed for 5 days.
- The backend does the sums for the table and `lib/indicators.ts` for the
  chart, so a change to one has to be made in the other.

| Endpoint | Returns |
|---|---|
| `POST /api/extended` with `{items: [{symbol, date, exit}]}` | `{values, failed}`: per item `{before, peak}`, each `{day, multiple, above_pct, atr_pct, climax}`, or null |
| `GET /api/extended/now?symbol=NET` | `{ok, value, error}` |

### QQQ columns in the Positions table

After ABV/50 and ABV/200, two columns show QQQ on the day each position was
opened (`src/lib/qqqAtEntry.ts`), in the same colours and names as the
chart backgrounds, whichever background the charts are set to.

- **QQQ MA trend** is the Index MA Trend zone that day, or "No colour".
  It only uses that day's averages, so it never changes later. "9/20 cross
  above MA 50" shows as "9/20 × MA 50" to keep the column narrow.
- **QQQ phase** is the Market Phase as it looked on the day: worked out
  from QQQ's closes up to and including that day. When today's chart names
  that day differently, a dot in that phase's colour follows it. For
  example, an uptrend that turned out to be the start of a sideways
  stretch, which is only known after 30 days.
- Hovering a cell shows the detail. For the MA trend, its rule. For the
  phase: which day of the phase it was and the move so far, then and as
  drawn today, and the phase on the day you sold.
- Both use one request for QQQ's daily bars, as far back as the server goes
  (10 years), shared by the Positions and Positions Stats tables and the
  Stats page's phase card. A carry-in, whose entry day isn't known, shows
  "—", as does a day QQQ has no close for yet.

To fit every column on a 1900px-wide screen, each cell is on one line:
the Date and Exit Date cells read "Oct 12, 2026 Mon 09:41:39", with the
time in the cell (there's no separate Time column), and the day rows
keep the long form. On a narrower screen the table scrolls sideways, and
Realized P&L stays pinned at its right edge.

### Filtering by QQQ phase

The Filters popover has a **QQQ market phase at entry** section, under
Price change before entry. It's on Positions, the Overview's Monthly P&L
card, Positions Stats and each Positions Simulate rule.

- **On the day** (the default) uses the phase as it looked when you
  bought. **As drawn today** uses today's chart instead. That is
  hindsight, because later moves redraw the phases, so its hint is amber
  and its chip reads "QQQ phase (as drawn): …".
- A bar shows how the positions the other filters keep split across the
  phases. Each phase's chip shows its count; a phase with none is greyed
  out.
- Picking phases keeps positions entered in any of them. **Quick** picks a
  whole kind of move at once: Up moves (Strong uptrend, Uptrend, Rally
  below MA 200), Sideways, or Down moves (Pullback, Correction, Downtrend,
  Crash).
- **No phase** is a carry-in (no entry day) or a day before QQQ has 200
  closes.
- It filters by the entry day, whatever Group by is set to. Like breadth,
  it waits for QQQ's bars to load before it filters anything.
- In a link it's `qqqPhase=strongUp,up`, or `qqqPhase=drawn:sideways` for
  As drawn today.

For example, over the 563 closed positions without carry-ins, Strong
uptrend and Uptrend on the day keep 456 of them. Sideways as drawn today
keeps 204.

## Searching the Positions table

The box in the middle of the Positions table's top row looks in each
position's symbol, its journal tags and its journal note. On a window too
narrow to keep it centred beside the Breadth and gaps switches, it gets a
line of its own above them. It isn't case-sensitive and
matches part of a word, so "HPE" finds HPEn and "chas" finds the Chased tag.
With more than one word, every word has to be found: "short swing" keeps the
positions whose note says both.

- It narrows the table only. The header total, the QQQ chart and the streak
  strip keep showing everything the page's filters kept. Inside the box,
  "4 of 158 · +$2,357.42" counts the matches and adds up their P&L.
- Matches are highlighted. A note match shows the part of the note around
  it, under the row's tags.
- The side panel's ↑ ↓ step through the matches only.
- Esc empties the box. The search isn't saved, so it starts empty each visit.

## Carry-ins

A carry-in is a position opened before the loaded statements start: its
first trade already closes something, so its entry day and price are
unknown. The Positions table marks it **Carry-in**.

- `GET /api/positions?period=…&carry_in=include|exclude|only` filters them
  on the server: `include` (the default) keeps every position, `exclude`
  drops the carry-ins, `only` keeps nothing else. `carry_in_count` in the
  answer is how many there are before that filter, whichever was asked for.
- The Positions page asks the API for its carry-ins. With **Carry-in only**
  on it asks for `only`. Otherwise, under **Group by: Entry date** it asks
  for `exclude`, as Positions Overview's Monthly P&L and the Positions Stats
  phase cards leave them out, so the three add up to the same total; under
  Exit date it asks for `include`. Switching either, changing the year, the
  poll and Refresh each ask again. The button's count is `carry_in_count`.
- Positions Stats asks the same way, with its own **Carry-in only** (off
  unless switched) and its own Group by.
- Positions Overview asks the same way too, with its own **Carry-in only**
  (off unless switched) and the Group by it shares with Positions. Every
  part of the page follows the answer: under Entry date the headline's
  Total realized and the top winners and losers leave carry-ins out as well
  as the charts. A month's link to Positions carries Carry-in only along.
- The other positions pages share one `include` answer and hide carry-ins
  themselves where they need to (`carryInMatches` in
  `frontend/src/lib/positionFilters.ts`). Open Positions leaves them out and
  says how many.

## Positions Stats

**Positions Stats** in the nav shows statistics over your closed positions.
**All / Open only / Closed only** in the header, Closed only unless switched,
adds open positions: one counts by the P&L it has realized so far, so only
those that have sold part of their shares show up. The page remembers it,
apart from the Positions page's. It starts with one chart, **How big your wins and losses are**: one bar per
slice of each position's result, losses red and wins green. A switch on the
card picks the unit, and the page remembers it:

- **R** (the default) is realized P&L ÷ **1R**, where 1R is the average loss
  of the positions shown. That's the same sum as the Avg R:R on the Monthly
  card (avg win $ ÷ avg loss $), so the average loss sits at −1R and the
  average win at your Avg R:R. 1R follows the year and the filters: filter to
  Short and 1R becomes the shorts' own average loss. The card shows what 1R
  is in dollars. Bars are half an R wide from −4R to +10R; the end bars hold
  everything past them. Hovering a bar also shows its range in dollars.
- **% of cost** is realized P&L ÷ what the position cost to open (each
  entry's quantity × price), one bar per percent from −10% to +10%. A
  carry-in, opened before the loaded statements, has no known cost, and an
  open position isn't finished, so both are left out here and the card says
  how many. R needs only the P&L, so in R they count -- under Exit date or
  Carry-in only. Under Entry date carry-ins are left out of every chart on
  this page, R included (see [Carry-ins](#carry-ins)).

- **ADR** is that % of cost ÷ the stock's [ADR%](#adr-in-the-positions-table)
  before you opened the position, so −1 is a loss as big as the stock's
  normal day and +2 a gain of two of them. It shows whether your stops sit
  inside a stock's normal movement. Bars are a quarter wide from −1.25 to
  +3. Carry-ins, open positions and stocks without an ADR% are left out of
  this chart only, and the card says how many.

Each way it's before commission, like the P&L itself, and cash
conversions aren't counted.

- Dashed lines mark the average loss and the average win. In R the summary
  under the chart says how many losses stayed within 1R, how many went past
  2R, how many positions made 5R or more and what the total would be without
  them; in % of cost, losses within −3% and positions at +10% or more;
  in ADR, losses within half a normal day, losses past a full day, and wins
  of a full day or more.
- Hover a bar for how many positions it holds, their share and their P&L.
  Click it to list those positions below, in the same table as the
  Positions page, with **Return** (% of cost) and **R** columns added. Click
  the bar again, or × on its chip, to let go.
- The year switch, the symbol pills and the **Filters** popover work as on
  the Positions page, with the date range on the **Group by** date. This page keeps
  its own filters, so setting one here doesn't change Positions. With a
  filter on, the bars keep the unfiltered scale and a dashed outline shows
  each bar's size before filtering, measured with the same 1R.

### New positions per day

Under the histogram, a card shows how many positions you open a day and how
the later ones do: the average a day, the most in one day, and how many days
had more than 2. Two charts follow:

- **Realized P&L by order in the day**: a bar for your 1st, 2nd, 3rd, 4th and
  5th-or-later new position of the day, with its positions, won · lost, win
  rate, Avg R:R and P&L per position. The switch changes it to **How busy the
  day was**: days with 1, 2, 3, 4 and 5 or more new positions. The page
  remembers it. Point at either choice for what it answers and an example.
- **Month by month**: the P&L of each day's 1st and 2nd position against the
  3rd and later, with the new positions a day and the days over 2. Hover a
  bar for its numbers. Empty months fold away as on the phase chart below.

Click a bar in either to list its positions below.

- It counts as the [Daily limit](#positions-simulate) does: in the order you
  opened them, where adding to a position you already hold isn't a new one,
  and one that's still open takes its place in the day.
- The order is worked out before the filters, so your 3rd trade of a day
  stays the 3rd when a filter hides the first two. The three figures then
  cover the days of the positions shown, with every position opened on them.
- The day is always the one you opened the position on, also with **Group
  by** on Exit date. A carry-in's isn't known, so it's left out, with a line
  saying how many.

### Results by ADR%

Next, a card asks whether you do better in calm stocks or fast ones. It
groups the same positions by the stock's
[ADR%](#adr-in-the-positions-table) before you opened them: under 4%, 4 to
6%, 6 to 8%, 8 to 10%, and 10% or more (a stock at exactly 6% is in 6 to
8%).

- Each range has a Realized P&L bar with its positions, won · lost, win
  rate, Avg R:R, P&L per position and **Biggest win**, which shows when one
  trade makes a range look good. Click a bar to list its positions below.
- On top are the typical ADR% of all of them, of your winners and of your
  losers. They're medians: half were lower, half higher.
- It follows the year, the symbols and the filters. Positions without an
  ADR% are left out, with a line saying how many.

### Results by Extended

The card under it asks whether you do better buying early or late in a run.
It groups the same positions by how
[extended](#extended-in-the-positions-table) the stock was the day before you
opened them: 0 to 2×, 2 to 4×, 4 to 5×, 5 to 7×, 7 to 9×, 9 to 11×, and 11× or
more (a stock at exactly 4× is in 4 to 5×). Stocks that were under their MA 50
get a bar of their own, **Below MA 50**, which is hidden when there are none.

It works like the ADR% card: the same rows, medians on top, and a click lists
a bar's positions. Positions without an Extended value are left out, with a
line saying how many: it needs 50 trading days of prices before the entry.

### By QQQ market phase

Under that, **Win rate, Realized P&L and positions in each market
phase** groups the same positions (same year, symbols and filters) by QQQ's
[market phase](#market-phases) on one day of each, and by that day's month.
**Group by** in the toolbar picks the day: **Entry date** (the default), the
day it was bought, or **Exit date**, the day it was sold. It's this page's
own, so switching it doesn't change Positions or Positions Overview, and it
also sets the date the Filters range checks and the days the table below
groups by.

- A card per phase, plus **All phases**, shows
  its Realized P&L, positions, win rate (positions with P&L above $0, out
  of all) and **Avg R:R** (the average win $ ÷ the average loss $, as on
  the Monthly card; "—" without a win and a loss), and under its P&L the
  dollars won by its winners and lost by its losers. Click a card to chart
  that phase month by month: a P&L bar per month, with its positions, won,
  lost, wins · losses, win rate and Avg R:R under it. Every phase is drawn on
  the same dollar scale, so picking a card shows its months against the
  others.
- The **QQQ phase** switch picks which phase: **On the day** (the default),
  worked out only from QQQ's closes up to that day, what you could have
  seen then; or **As drawn today**, the phase today's chart shows for that
  day, with hindsight. The page remembers it. Phases are redrawn as the
  market moves (a sideways stretch is only known after 30 days), so the two
  often differ; the ⓘ says how many of the positions shown change phase.
- Hover a month for its positions, won and lost (dollars and positions), win rate, Avg R:R, P&L and P&L per
  position. Click it to list those positions below, in the same table a
  histogram bar fills; picking one lets go of the others.
- Months with nothing bought (or sold) show "none"; a run of 3 or more such months folds
  away, marked by a dashed line and "N mo. none before" on the next month.
  With many months the chart scrolls sideways and starts at the newest.
- A position with no phase on its day (a carry-in under Entry date, or a
  day before QQQ has 200 days of prices) is left out, with a line saying how
  many.

## Positions Simulate

**Positions Simulate** in the nav asks: what if you had sized differently?
Each **rule** is a set of conditions from the Positions **Filters** popover
(ABV/50, ABV/200, price change, side, tags, dates, Realized P&L and
so on), and a size: **× X** buys X times the quantity, **÷ X** a
1/X share of it, X from 1 to 5, and **Exclude** leaves the positions out,
as if those trades were never taken. Every position the rule matches gets
that size; the rest stay as they were. The page then shows your realized
P&L, risk and stats as they would have been. Up to 5 rules; a new page
starts with one, ABV/50 50–100% at ×2. The page remembers the rules, and
they go into the link too, so a link opens the same simulation.

- **On and off.** Each rule has a switch. An off rule resizes nothing: it's left out of the totals, the overlaps and the
  banners. It keeps its number, conditions and size, still counts towards
  the 5, and stays off in the link (`off=1`). **Turn all off** / **Turn all
  on** sits over the rules.
- **Expand and collapse.** Click a rule's name to collapse its card to a
  short summary: its size, its conditions, how many positions it matches and
  what it changes in the P&L on its own. A warning sign stays when it
  overlaps another rule. The daily limit and cold streak collapse too, and
  **Collapse all** / **Expand all** does every card. Turning a rule off
  collapses it; you can open it again and edit it while it's off. This
  browser remembers which are collapsed; the link doesn't carry it.
- **Overlaps multiply.** A position that two rules match gets both sizes:
  ×2 and ×1.5 make ×3, ×2 and ÷2 cancel out. The order of the rules doesn't
  matter. When any position is matched by more than one rule, a banner says
  which rules overlap, at what combined size and on how many positions
  (**Show them** lists them), and each rule's card says it too. It turns red
  when a combination reaches ×4 or more, or ÷4 or less.
- **Exclude** is × 0, so it wins any overlap: a position an Exclude rule
  matches is left out whatever the other rules say. The banner says so, and
  is grey when every overlap is one of those. An excluded position's P&L
  and commission are $0, with either commission setting: a trade not taken
  pays none. It's left out of the simulated side's counts rather than
  counted as a $0 trade, so the simulated win rate, Avg R:R, 1R, the R
  histogram and the phase cards are worked out without it; the actual side
  keeps every position. With an Exclude rule on, the **Excluded** tile
  (how many, and their actual P&L) takes the place of Resized, and the
  Win rate tile shows the counts, e.g. "3 of 4 → 2 of 3". In the
  table an excluded position stays listed, with **Excluded** as its size
  and $0 simulated; in the link it's `e=` with the X it goes back to.
- **Commissions** — **Scale with size** (the default): the whole P&L,
  commission included, is multiplied, as if a bigger order paid
  proportionally more. **Stay fixed**: only the P&L before commission is
  multiplied, and each position keeps the commission it paid.
- **Realized P&L is hindsight.** A rule can pick positions by it (losses
  over $250, say), always by the actual P&L, whatever the other rules do.
  You couldn't have sized by it at entry, so the rule gets a **Hindsight**
  badge, and a banner over the results says to read the difference as what
  those trades cost or made you, not what a sizing rule would have earned.
- **Daily limit** (`src/lib/simDaily.ts`) sits under the rules: "After my
  first 2 new positions in a day, skip the rest", or make the rest a smaller
  size (0.10 to 1.00). The limit is 1 to 20. Like the cold streak below, it's
  off until you switch it on and doesn't count towards the 5 rules.
  - It runs after your own rules and before the cold streak. A position an
    Exclude rule leaves out doesn't use up a place, and one skipped here
    works like Exclude: it doesn't count towards the cold streak either.
  - A day's positions count in the order they were opened, open ones
    included, whatever the page lists. Adding to a position isn't a new one;
    buying a stock back after closing it is. Cash and carry-ins don't count.
  - Its card lists the latest day it changed, position by position.
  - In the link it's `daily=2` (skip) or `daily=2,0.5` (the rest at 0.5×).
- **Cold streak** (`src/lib/simCold.ts`) sits under that and trades
  smaller after a poor run: "Make new trades 0.5× size when 1 or fewer of my
  last 10 closed trades won". It's off until you switch it on, and doesn't
  count towards the 5 rules.
  - The size is 0.10 to 1.00, typed or picked. Counting by **days** instead
    of closed trades asks for a win rate over the last 7 to 30 days, and
    needs at least 5 trades closed in them.
  - It always runs last, after the daily limit. A trade an Exclude rule or
    the limit leaves out doesn't count towards the streak; × and ÷ rules don't matter to it, as they never turn
    a loss into a win. Its size multiplies with theirs, like any overlap.
  - It only uses what was known at entry: a trade counts once its last exit
    has filled, and with fewer closed trades than it looks back on, size
    stays normal. A win is a realized P&L above $0. Cash and carry-ins don't
    count.
  - It looks back over every downloaded year, whatever year is picked.
  - Its card shows the trades your next entry would be judged by, and the
    drawdown and P&L without and with it, on top of the other rules.
  - In the link it's `cold=0.5,1,10` (size, wins, trades) or
    `cold=0.5,15%,14d` (size, win rate, days). A link with rules and no
    `cold=` opens with it off.
- Quantities aren't rounded to whole shares: ×1.5 of 3 shares is 4.5.
- A rule that uses breadth or price changes matches nothing until those have
  loaded, rather than everything.

What changes and what doesn't: the total, every month and phase, the
drawdown, the capital at work and the biggest loss all change. So do **1R**
(the average loss) and **Avg R:R** (avg win $ ÷ avg loss $), because a rule
that resizes more wins than losses, or the bigger ones, moves the two
averages apart. Win rate and % of cost stay the same while commissions
scale; with fixed commissions a small win can turn into a loss after
resizing down, or the other way round, and the Win rate tile says how many.

The page shows:

- **Actual realized**, **Simulated realized**, the **Difference** and how
  many positions were **Resized**.
- Risk, actual → simulated: **Max drawdown**, **Peak capital at work** (the
  most entry cost open at once), **Biggest single loss**, **Avg R:R**, **1R**
  and **Win rate**.
- The cumulative P&L, actual and simulated, by the **Group by** date.
- **Where the difference comes from**: one row per combination of rules,
  then the positions no rule resized, then the total.
- **R per position**, the Positions Stats histogram: filled bars are
  simulated, the dashed outline is the actual. **Same 1R** measures both in
  the actual 1R, so a resized loss shows as more (or fewer) R; **Each its
  own 1R** measures the simulated positions in their own average loss.
- **By QQQ market phase · per month**, the Positions Stats card, with the
  simulated P&L, the actual one and the difference per phase and per month,
  and Avg R:R as actual → simulated. In the monthly bars the solid bar is
  simulated and the dashed outline actual (a white dashed line inside a bar
  that outgrew it); the stretch between them is striped green where the
  simulation did better and red where it did worse, and hovering a month
  says by how much. Its **QQQ phase** switch starts on **As
  drawn today** here, not On the day as on Stats.
- The positions themselves, by default every resized one (click a
  histogram bar or a month to list those instead), in the table from the
  Positions page: by day, with its search, breadth columns, trading-day
  gaps and Return and R (in the actual 1R). **Size**, **Simulated** and
  **Difference** sit after Realized P&L and stay on screen with it when the
  table scrolls; each day band shows that day's simulated total and
  difference too. Clicking a ticker opens the side panel, with a
  **Simulation** box on top: the rules that matched, the size, the quantity
  before and after, and the actual, simulated and difference.

The year switch, **All / Open only / Closed only** (Closed only by
default), **Carry-in only** and **Group by** (Entry date by default) work
as on Positions Stats and are this page's own. An open position counts, and
is resized, by the P&L it has realized so far, and its capital is at work
up to today; Group by also sets the
date a rule's date range checks. It's all worked out in the browser from
the `/api/positions` response: nothing is sent back or saved on the server.

## Claude skill: reduce drawdown

In Claude Code, `/reduce-drawdown 2025-2026` (or just asking how to reduce
your drawdown) tests sizing and skipping rules on your closed positions and
recommends what would have cut it, with Positions Simulate links to check. It
only reads this project's API. The instructions and the script are in
`.claude/skills/reduce-drawdown/`; the script also runs on its own:

```bash
uv run python .claude/skills/reduce-drawdown/scripts/analyze.py 2025-2026 --capital 20000
```

## Market breadth (ABV/50, ABV/200)

The two strips under the side panel's QQQ chart show, for each trading day,
the percentage of US stocks that closed above their own 50-day (ABV/50) and
200-day (ABV/200) simple moving average.

The side panel's **Transactions** card also shows each trading day's
readings in its day rows, as `50 35.6%  200 44.6%`. These are taken at the
close before that day, the same rule the Positions table's ABV/50 and
ABV/200 columns use, because a day's own reading exists only after it
closes. Days with a buy (Opened or Added) are outlined, so the market at
each entry is easy to spot. Readings use the same colours as the table:
orange for 20–30 and 70–80, green at 20 or below, and red at 80 or above.

### Where the data comes from

The closes are read from **trading-dashboard's
`backend/data/stock_close.parquet`**. This project reads that file where it
is and never copies it, writes to it or refreshes it. There's one copy of the
data on disk, and trading-dashboard maintains it.

trading-dashboard builds the file itself (`services/market_data.py`):

- **Universe:** every ticker on the Finviz screener with the industry filter
  "Stocks only (ex-Funds)", about 5,600 US stocks.
- **Prices:** daily closes from Yahoo Finance (yfinance), downloaded in
  batches with `period="max"` and `auto_adjust=True`, so they're adjusted for
  splits and dividends.
- **Layout:** one row per trading day (a `Date` column, back to 1962) and one
  column per ticker.
- **Freshness:** trading-dashboard downloads it again once the file is more
  than 7 days old (its `STOCK_DATA_MAX_AGE_DAYS` setting), or on demand with
  its `POST /api/stock-data/refresh`. The strips therefore end on the file's
  last day, and their label says "as of" that date when it's older than the
  chart's last bar.

If the file isn't there or can't be read, the strips show "Breadth data
unavailable" and the rest of the dashboard is unaffected. If trading-dashboard
lives somewhere else, set `BREADTH_CLOSE_PATH` in `.env`.

### How it's calculated

The calculation, the cache and the API are this project's own
([sources/breadth.py](src/ibkr_pnl/sources/breadth.py)). The formula is the
same as trading-dashboard's, so both apps show the same numbers:

- A stock counts on a day when it has a close **and** a full N-day average.
  A gap anywhere in the window leaves it out until it has N closes again.
- It's "above" when that close is strictly greater than its average.
- The reading is `above / total × 100`, rounded to one decimal.

Only rows from `BREADTH_START` onward are used, plus 199 earlier days to warm
up the 200-day average. The file is read 100 tickers at a time, so working it
out takes under a second and about 120 MB of memory at its peak. The result
is saved to `.cache/breadth_history.json` and reused, including after a
restart, until the parquet changes. The server also works it out in the
background when it starts.

| Endpoint | Returns |
|---|---|
| `GET /api/breadth/history?ma=50` (or `200`) | `{ok, ma, as_of, points: [{date, pct, above, total}], error}` |
| `GET /api/breadth/status` | the parquet path, whether it was found, its last date, the ticker count, when the series was last worked out, and any error |

`total` on each point is how many stocks backed that reading. The universe
is today's listings, so companies that have since been delisted are missing
from older dates, and older readings lean slightly high.

Checked on 2026-12-23 against trading-dashboard's own breadth calculation:
every one of the 2,003 sessions since 2019 matched exactly, for both ABV/50
and ABV/200.

## Journal (tags and notes)

Each position's side panel, and its full page, has a **Journal** card under
Transactions. It has one-click tags for **Setup** (pick one), **Mistakes**
(pick any) and **Plan** (followed it? Yes / Partly / No), and a free-text
note. Changes save as you click and type. **+ tag** adds a tag to its
group, and that tag is offered on every position from then on. The
Positions table shows each position's tags in a **Journal** column, with a
note icon whose tooltip is the start of the note. The Filters popover's
**Journal tags** section keeps positions with any of the picked tags, or
with no tags at all.

### The Positions Journal page

**Positions Journal** in the nav (or **Edit tags** on the card) is where the
tags are set up. It lists every tag in one table, grouped, with how the
positions you tagged did in the selected year: how many, the win rate
among the closed ones, and realized P&L. **View →** opens Positions
filtered to that tag.

- Click a tag to edit it in the drawer: name, group, colour, and a
  meaning (shown when you hover the tag). Drag rows, or use ↑ ↓, to
  reorder a group.
- **Archive** hides a tag from the Journal card and the filter, but keeps
  it on the positions that already have it. **Restore** brings it back.
- **Merge into** folds a tag into another of its group: every position that
  had it gets the other tag instead. Use it for duplicates like "Chase" and
  "Chased".
- **Delete** is only offered for a tag no position has; one in use is
  archived or merged instead, so no position loses a tag silently.
- A group's pencil edits the group: its name, **Pick one** or **Pick any**,
  and a hint. A pick-one group with a hint (like Plan's "followed it?")
  shows its tags as a row of buttons. Switching a group to Pick one waits
  until no position has two of its tags. **+ New group** adds one, e.g.
  Market or Emotion.

### Where it's kept

Everything is saved in one file, `data/journal.json`, through this
project's own API. Git ignores the file, so it stays on this machine. It's
kept apart from `.cache/`, so clearing the Flex cache never deletes a note.
The file doesn't exist until the first save; until then the default tags
are used.

Tags are numbered `t1`, `t2`, … and groups `g1`, `g2`, … from counters kept
in the file (`next_tag`, `next_group`). A number is never reused, and it
isn't built from a name. So renaming a tag or group, moving a tag to
another group, or deleting one and later adding another by the same name
never changes what an old entry points at. A file from an older version
(ids like `setup.breakout`, no colours) is upgraded the first time it's
read, and the original is kept beside it as `journal.before-upgrade.json`.

IBKR gives positions no id, so each entry is keyed by symbol, direction,
and the first entry's date and time. A position keeps its entry when it
closes, and when the Flex statement is fetched again.

| Endpoint | Does |
|---|---|
| `GET /api/journal` | the groups, every entry, and the tag colours |
| `PUT /api/journal/entry` | save one position's `{key, tags, note}`; no tags and a blank note removes the entry |
| `POST /api/journal/tags` | add a tag: `{group, name, color?, meaning?}` |
| `PATCH /api/journal/tags/{id}` | change a tag's `name`, `color`, `meaning`, `group` or `archived` |
| `DELETE /api/journal/tags/{id}` | delete a tag; 409 while a position has it |
| `POST /api/journal/tags/{id}/merge` | fold it `{into}` another tag of its group |
| `PUT /api/journal/groups/{id}/order` | reorder a group's tags: `{ids}` |
| `POST /api/journal/groups` | add a group: `{name, pick, hint?}` |
| `PATCH /api/journal/groups/{id}` | change a group's `name`, `pick` or `hint` |
| `DELETE /api/journal/groups/{id}` | delete a group and its tags; 409 while a position has one of them |

Each change to the tags or groups returns the whole journal as it now
stands.

## Verifying the numbers

The test that actually matters is a cross-check against IBKR itself:

```bash
uv run python -m ibkr_pnl.sources.flex --dump statement.xml
```

This writes the raw statement and prints the summed `fifoPnlRealized`,
summed `ibCommission`, and the net (`fifoPnlRealized + ibCommission`).
Compare **`sum fifoPnlRealized`** — not the net figure — against Client
Portal's own realized P&L; that's what the dashboard displays throughout.

This was checked against a real account: the whole-statement gross sum
landed within a couple of dollars of Client Portal's own YTD total (the
small gap was fully explained by a handful of trades in the few days
outside the fetched date range), while the net figure was off by hundreds
of dollars. IBKR's own "Realized P&L" is gross — commission is a separate
line item, not netted into it. `RealizedTrade.net_pnl` is still available
in the API if you want a commission-inclusive figure for your own use, but
it is not what the headline or ledger show.

`statement.xml` contains your account number and full trade history — it is
gitignored, but delete it when you are done.

## Tests

```bash
uv run pytest
```

Covers the Flex parser (including expired-token envelopes and the
multiple-levels-of-detail trap), the merge rule (including the
Gateway-plus-Flex double-count case), and the breadth calculation on small
made-up price files (warm-up, gaps, batching, caching, a missing file).

## Layout

```
src/ibkr_pnl/
  config.py           settings from .env
  models.py           shared data model
  sources/flex.py     SendRequest -> poll GetStatement -> parse
  sources/gateway.py  persistent ib_async connection, reqPnL subscription
  sources/breadth.py  ABV/50 + ABV/200 from trading-dashboard's close parquet
  sources/adr.py      ADR% before each position's entry, from Yahoo's highs and lows
  sources/extended.py how extended each position's stock was before entry and at most while held
  sources/entry_store.py  asking Yahoo for those two, and keeping the answers on disk
  cache.py            per-year disk cache + failure backoff
  history.py          per-year downloads, one at a time
  journal.py          journal tags and notes, in data/journal.json
  aggregate.py        merges both sources
  server.py           FastAPI: /api/*, plus serving the frontend build
  static/index.html   fallback dashboard, used when frontend/build is absent

frontend/
  src/app.css                     design tokens (shared with ui-reference)
  src/routes/+page.svelte         Overview: headline + cumulative chart
  src/routes/transactions/        the per-trade ledger
  src/routes/history/             download past years
  src/lib/api.ts                  typed client; Decimals arrive as strings
  src/lib/format.ts               money/date formatters, tone helper
  src/lib/stores.ts               data stores + persisted filter preference
  src/lib/components/             PageHeader, SegToggle, ledger, chart, badges
  src/lib/components/BreadthPane.svelte   one breadth strip under a price chart
  src/lib/components/PositionsBrowser.svelte   the Positions table with its side panel, for any page
  src/lib/positionSearch.ts               the table's search: symbol, journal tags, note
  src/lib/chartBackgrounds.ts            chart backgrounds (Index MA Trend, Market Phases) for the Background menu
  src/lib/extended.ts                    words and counts for the Extended marks (dots and C): chip, key, hover line
  src/lib/marketPhases.ts                Market Phases, ported from its TradingView script
  src/lib/qqqAtEntry.ts                  QQQ's MA trend and phase on a day, for the table's QQQ columns
  src/lib/adr.ts, components/AdrCell.svelte  ADR% before entry, and the table's cell
  src/lib/extendedAtEntry.ts, components/ExtendedCell.svelte  Extended before entry, and the table's cell
  src/lib/entryStore.ts, components/EntryCell.svelte  what those two share: loading, and the cell with its tooltip
  src/lib/breadth.ts, breadthZones.ts     breadth loader; strip colours and levels
  src/routes/positions/journal/   Positions Journal: the journal's tag settings
  src/routes/positions/stats/     Positions Stats: the return histogram and phase card, with the Positions filters
  src/lib/components/NewPerDay.svelte     Positions Stats' card: P&L by order in the day, by how busy it was, and by month
  src/lib/components/AdrRanges.svelte     Positions Stats' card: results by the stock's ADR% before entry
  src/lib/components/ExtendedRanges.svelte  Positions Stats' card: results by how extended the stock was before entry
  src/lib/components/EntryRanges.svelte   what those two share: the card, its ranges and medians
  src/lib/components/PnlBars.svelte       P&L bars with a table under them, for the three cards above
  src/lib/components/PhaseMonthly.svelte  Positions Stats' card: win rate, P&L and positions per month by QQQ phase
  src/routes/positions/simulate/  Positions Simulate: resize positions by rule and see the P&L
  src/lib/simulate.ts                     the simulator's maths: sizes, overlaps, totals, drawdown, capital
  src/lib/simRules.ts                     its rules: defaults, saving, the rules= link parameter
  src/lib/simDaily.ts                     its daily limit: the day's order, saving, the daily= link parameter
  src/lib/dayOrder.ts                     Positions Stats: each position's place in its day, and the picked bars
  src/lib/monthAxis.ts                    the months along a monthly chart, folding empty runs
  src/lib/components/SimDailyCard.svelte, SimColdCard.svelte, SimLateCard.svelte, PickBox.svelte  the two cards that run last, their frame, and the type-or-pick box
  src/lib/simCold.ts                      its cold streak rule: the look-back, saving, the cold= link parameter
  src/lib/components/SimRuleCard.svelte, SimOverlapWarning.svelte, SimHindsightWarning.svelte, SimCumulativeChart.svelte  its rule card, overlap and hindsight banners, chart
  src/lib/components/ZonePill.svelte      a background zone (MA trend, phase) as a coloured pill
  src/lib/positionReturn.ts               a position's return (P&L ÷ entry cost) and 1R (average loss)
  src/lib/journal.ts                      journal store; JournalCard, JournalTagFilter
```

## Notes

- **Ledger columns follow your Flex Query.** Price, Amount, Commission and
  Time only appear if the query exports those fields; columns with no data
  anywhere are hidden, and the ledger header names what's missing. Add the
  fields in Client Portal and they come back on their own.
- **Multi-currency:** if trades that actually carry realized P&L span
  currencies, totals add raw values without FX conversion and the page says
  so. A foreign-currency *opening* trade is ignored for this — it contributes
  exactly 0, so it can neither distort a total nor relabel the headline.
- **Rate limits:** the Flex token allows 1 request/second and 10/minute.
  Statements are cached for 15 minutes (`FLEX_CACHE_TTL_SECONDS`); append
  `?refresh=1` to `/api/pnl` to force a fetch.
- **Not in v1:** per-symbol breakdown, period switcher, gross/net commission
  split. The data model already carries the fields for all three.
