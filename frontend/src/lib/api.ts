/**
 * Typed client for the FastAPI backend.
 *
 * Paths are relative, never absolute: Vite proxies /api to :9001 in dev and
 * FastAPI serves this build itself in production, so the same origin applies
 * in both and no CORS is involved.
 *
 * Every Decimal field below is typed `string`, NOT `number` -- pydantic
 * serialises Decimal as a JSON string ("7259.493481") to avoid float drift.
 * Typing them as number would type-check fine and then silently concatenate
 * at runtime, so callers must pass them through Number() (see lib/format.ts).
 */

/** "YYYY-MM-DD" */
export type IsoDate = string;
/** ISO 8601 timestamp */
export type IsoDateTime = string;
/** A pydantic Decimal, serialised as a string. Convert with Number(). */
export type DecimalString = string;

export type TodaySource = "gateway" | "flex" | "none";

/** One execution from a Flex Activity statement -- opening or closing. */
export interface RealizedTrade {
  symbol: string;
  trade_date: IsoDate;
  /** fifoPnlRealized exactly as Flex reports it -- gross, before commission. */
  realized_pnl: DecimalString;
  commission: DecimalString;
  currency: string;
  asset_category: string;
  quantity: DecimalString;
  buy_sell: string;
  /** "HH:MM:SS", or "" when the Flex Query omits Date/Time. */
  trade_time: string;
  trade_price: DecimalString | null;
  trade_money: DecimalString | null;
  order_type: string;
  notes_codes: string;
  exchange: string;
  /** Shared by every execution that filled the same order; "" when the Flex
   *  Query omits IB Order ID. */
  ib_order_id: string;
  /** realized_pnl + commission. Available, but not what the dashboard shows. */
  net_pnl: DecimalString;
  /** False for a trade that only opened or added to a position. */
  is_realizing: boolean;
}

export interface GatewayState {
  connected: boolean;
  realized_pnl: DecimalString | null;
  unrealized_pnl: DecimalString | null;
  daily_pnl: DecimalString | null;
  account: string;
  updated_at: IsoDateTime | null;
  error: string;
}

export interface CumulativePoint {
  date: IsoDate;
  realized_pnl: DecimalString;
  cumulative: DecimalString;
  trade_count: number;
}

export interface DayGroup {
  date: IsoDate;
  total_pnl: DecimalString;
  trades: RealizedTrade[];
}

export interface PnLResponse {
  headline: DecimalString;
  today: DecimalString;
  currency: string;
  today_source: TodaySource;
  series: CumulativePoint[];
  trade_count: number;
  gateway: GatewayState;
  flex_ok: boolean;
  flex_error: string;
  flex_fetched_at: IsoDateTime | null;
  account_id: string;
  currency_warning: string;
  period: string;
  /** Which years this figure actually covers -- "all" merges only the years
   *  already downloaded, so a partial total must never look complete. */
  years_covered: number[];
}

export interface TransactionsResponse {
  total_realized: DecimalString;
  trade_count: number;
  from_date: IsoDate | null;
  to_date: IsoDate | null;
  /** Newest day first. */
  days: DayGroup[];
  flex_ok: boolean;
  flex_error: string;
  flex_fetched_at: IsoDateTime | null;
  account_id: string;
  period: string;
  years_covered: number[];
}

/** One order's contribution to a position -- entry (added to it) or exit
 *  (reduced it). Already collapsed across that order's partial fills.
 *  quantity is always a positive magnitude; direction lives on Position. */
export interface PositionLeg {
  trade_date: IsoDate;
  trade_time: string;
  buy_sell: string;
  price: DecimalString | null;
  quantity: DecimalString;
  fill_count: number;
  realized_pnl: DecimalString;
  commission: DecimalString;
  /** "" when every fill shares one order, or the Flex Query omits IB Order ID. */
  ib_order_id: string;
  /** Share of the position's total size this exit accounts for. Exit legs
   *  only -- null on entry legs. */
  pct_of_position: DecimalString | null;
}

/** One round trip: a symbol's net quantity moving away from zero and
 *  (usually) back. */
export interface Position {
  symbol: string;
  asset_category: string;
  currency: string;
  direction: "long" | "short";
  is_open: boolean;
  /** The very first trade we see for this symbol already closes something --
   *  its opening trade happened before the fetched date range, so
   *  open_date/open_time/entry_price are unknown rather than guessed. */
  is_carry_in: boolean;
  open_date: IsoDate | null;
  open_time: string;
  entry_price: DecimalString | null;
  quantity: DecimalString;
  exit_date: IsoDate | null;
  exit_count: number;
  /** null while open with nothing realized yet. */
  realized_pnl: DecimalString | null;
  /** Summed across every entry and exit leg. */
  commission: DecimalString;
  entry_legs: PositionLeg[];
  exit_legs: PositionLeg[];
}

/** Position has no id of its own; these fields together identify one well
 *  enough in practice, and are what the detail page's URL carries. */
export function positionDetailParams(p: Position): URLSearchParams {
  return new URLSearchParams({
    symbol: p.symbol,
    open: p.open_date ?? "",
    openTime: p.open_time,
    exit: p.exit_date ?? "",
    dir: p.direction,
  });
}

/** The inverse of positionDetailParams -- resolves the detail page's query
 *  string back to the position it names. */
export function findPositionByParams(
  positions: Position[],
  params: URLSearchParams,
): Position | undefined {
  return positions.find(
    (p) =>
      p.symbol === params.get("symbol") &&
      (p.open_date ?? "") === (params.get("open") ?? "") &&
      p.open_time === (params.get("openTime") ?? "") &&
      (p.exit_date ?? "") === (params.get("exit") ?? "") &&
      p.direction === params.get("dir"),
  );
}

/**
 * GET /api/positions' `carry_in` (positions.py CarryIn): which carry-ins --
 * positions opened before the loaded statements, with no entry day or price
 * -- it returns: all of them with the rest ("include"), none ("exclude"),
 * or nothing but them ("only").
 */
export type CarryInMode = "include" | "exclude" | "only";

export interface PositionsResponse {
  /** Most recent activity first, after the request's carry_in. */
  positions: Position[];
  /** Carry-ins in the period before carry_in filters -- the same whichever
   *  mode was asked for. */
  carry_in_count: number;
  flex_ok: boolean;
  flex_error: string;
  flex_fetched_at: IsoDateTime | null;
  account_id: string;
  period: string;
  years_covered: number[];
}

export type YearState = "missing" | "downloading" | "stored" | "error";

export interface YearStatus {
  year: number;
  state: YearState;
  trade_count: number;
  realizing_count: number;
  realized_pnl: DecimalString;
  currency: string;
  downloaded_at: IsoDateTime | null;
  error: string;
  is_current: boolean;
  /** A closed, settled year: downloaded once, never re-fetched. */
  immutable: boolean;
  started_at: IsoDateTime | null;
}

export interface HistoryStatus {
  years: YearStatus[];
  /** The year currently downloading, if any. Only one runs at a time. */
  downloading: number | null;
}

/** The cache file's own shape -- what /api/history/{year}/raw returns. */
export interface RawStatement {
  ok: boolean;
  trades: RealizedTrade[];
  fetched_at: IsoDateTime | null;
  account_id: string;
  error: string;
}

/** One daily price bar. A plain number, not DecimalString -- this is chart
 *  display data, not an accounting figure. */
export interface OHLCVBar {
  time: IsoDate;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** What GET /api/market-data/ohlcv returns. `ok: false` is the normal state
 *  whenever Yahoo Finance doesn't recognize the symbol -- not every symbol
 *  will have a chart, and that's expected rather than an error to surface
 *  loudly. */
export interface MarketDataResult {
  ok: boolean;
  symbol: string;
  bars: OHLCVBar[];
  error: string;
}

/** What GET /api/market-data/company-info returns. `ok: false` is the normal
 *  state whenever Finviz doesn't cover the symbol -- expected, not an error
 *  to surface loudly. */
export interface CompanyInfoResult {
  ok: boolean;
  symbol: string;
  sector: string;
  industry: string;
  error: string;
}

/** One forward or reverse split. `ratio` is yfinance's own convention -- 3.0
 *  for a 3-for-1 forward split (1 old share becomes 3), 0.1 for a 1-for-10
 *  reverse split. See splitAdjustedPrice below. */
export interface StockSplit {
  date: IsoDate;
  ratio: number;
}

/** What GET /api/market-data/splits returns. `ok: false` is the normal state
 *  whenever Yahoo Finance doesn't recognize the symbol; an empty `splits`
 *  list with `ok: true` is the normal case for a symbol that's never
 *  split. */
export interface SplitsResult {
  ok: boolean;
  symbol: string;
  splits: StockSplit[];
  error: string;
}

/** Converts a fill's own nominal price onto the split-adjusted scale
 *  yfinance's historical bars are already on, by dividing out every split
 *  dated after the fill -- e.g. TSLA's 3-for-1 split on 2022-08-25 turns a
 *  pre-split $600 fill into $200, matching where that date's bars sit on
 *  today's chart. Without this, a price line for an old fill can land off
 *  the top of a tightly zoomed chart's own price scale, at a value the
 *  visible candles never actually reached. */
export function splitAdjustedPrice(price: number, tradeDate: IsoDate, splits: StockSplit[]): number {
  const ratio = splits.filter((s) => s.date > tradeDate).reduce((acc, s) => acc * s.ratio, 1);
  return price / ratio;
}

/** One session's market-breadth reading: `above` of `total` US stocks
 *  closed above their N-day SMA, `pct` the same as a percentage. */
export interface BreadthPoint {
  date: IsoDate;
  pct: number;
  above: number;
  total: number;
}

/** What GET /api/breadth/history returns. `ok: false` (no points) when the
 *  shared close data can't be found or read; `as_of` is its last session,
 *  which can trail the market. */
export interface BreadthHistoryResponse {
  ok: boolean;
  ma: number;
  as_of: IsoDate | null;
  points: BreadthPoint[];
  error: string;
}

/** What POST /api/price-change returns: `values[i][j]` is the i-th item's
 *  % change over `days[j]` trading days up to the close before its entry,
 *  null when there's no close history for that. */
export interface PriceChangeResponse {
  ok: boolean;
  days: number[];
  as_of: IsoDate | null;
  values: (number | null)[][];
  error: string;
}

/** What POST /api/adr returns: `values[i]` is items[i]'s average daily range
 *  % over the 20 trading days before its entry day, null when Yahoo has no
 *  such history -- or, for a symbol in `failed`, couldn't be asked now. */
export interface AdrResponse {
  days: number;
  values: (number | null)[];
  failed: string[];
}

/** What GET /api/adr/now returns: the same, up to the last finished
 *  session (`as_of`). */
export interface AdrNowResponse {
  ok: boolean;
  value: number | null;
  as_of: IsoDate | null;
  error: string;
}

/** How extended a stock was on one day: % above MA 50 (negative below it),
 *  its normal daily swing (ATR) as a % of price, and the first over the
 *  second. `climax`: the chart's "C". */
export interface ExtendedDay {
  day: IsoDate;
  multiple: number;
  above_pct: number;
  atr_pct: number;
  climax: boolean;
}

/** `before`: the last session before the entry. `peak`: the highest day from
 *  entry to exit, null before there is one. */
export interface ExtendedEntry {
  before: ExtendedDay;
  peak: ExtendedDay | null;
}

/** What POST /api/extended returns; null and `failed` as in AdrResponse. */
export interface ExtendedResponse {
  values: (ExtendedEntry | null)[];
  failed: string[];
}

/** What GET /api/extended/now returns: the last day's. */
export interface ExtendedNowResponse {
  ok: boolean;
  value: ExtendedDay | null;
  error: string;
}

/** A tag a position's journal can carry. Entries store `id` ("t" and a
 *  number, never reused), so renaming or moving a tag keeps the positions
 *  that have it. An archived tag isn't offered on new positions but stays
 *  on the ones that have it. */
export interface JournalTag {
  id: string;
  name: string;
  color: string;
  meaning: string;
  archived: boolean;
}

/** A row of tags in the Journal card -- Setup, Mistakes, Plan. `id` is "g"
 *  and a number. `pick`: "one" allows a single tag of the group per
 *  position, "any" several. A pick-one group with a `hint` shows its tags
 *  as a row of buttons with the hint beside it. */
export interface JournalGroup {
  id: string;
  name: string;
  pick: "one" | "any";
  hint: string;
  tags: JournalTag[];
}

export interface JournalEntry {
  tags: string[];
  note: string;
  updated_at: IsoDateTime | null;
}

/** What GET /api/journal (and every change to the tags) returns.
 *  `entries` is keyed by journalKey; `palette` is the colours a tag can
 *  take. */
export interface JournalResponse {
  groups: JournalGroup[];
  entries: Record<string, JournalEntry>;
  palette: string[];
}

export interface JournalTagPatch {
  name?: string;
  color?: string;
  meaning?: string;
  group?: string;
  archived?: boolean;
}

export interface JournalGroupPatch {
  name?: string;
  pick?: "one" | "any";
  hint?: string;
}

/** The key a position's journal entry is kept under: what stays the same
 *  for its whole life -- unlike its exit date, which moves while it's open. */
export function journalKey(p: Position): string {
  return [p.symbol, p.direction, p.open_date ?? "", p.open_time].join("|");
}

const BASE = "";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${path}`);
  return res.json() as Promise<T>;
}

/** For changes whose refusal the page shows: throws the server's own
 *  reason (FastAPI's `detail`), e.g. "3 positions have Chased: archive it,
 *  or merge it into another tag". */
async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = "";
    try {
      const err = (await res.json()) as { detail?: unknown };
      detail = typeof err.detail === "string" ? err.detail : "";
    } catch {
      // not JSON -- fall back to the status line
    }
    throw new Error(detail || `${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

async function put<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${path}`);
  return res.json() as Promise<T>;
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(
    `${BASE}${path}`,
    body === undefined
      ? { method: "POST" }
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${path}`);
  return res.json() as Promise<T>;
}

/** `period` is "all" or a four-digit year. The Flex token is rate limited
 *  (1 req/s, 10/min), so the backend caches aggressively and refuses
 *  concurrent downloads -- see downloadYear's `started` flag. */
export const api = {
  pnl: (period = "all"): Promise<PnLResponse> =>
    get<PnLResponse>(`/api/pnl?period=${encodeURIComponent(period)}`),
  transactions: (period = "all"): Promise<TransactionsResponse> =>
    get<TransactionsResponse>(`/api/transactions?period=${encodeURIComponent(period)}`),
  positions: (period = "all", carryIn: CarryInMode = "include"): Promise<PositionsResponse> =>
    get<PositionsResponse>(`/api/positions?period=${encodeURIComponent(period)}&carry_in=${carryIn}`),
  history: (): Promise<HistoryStatus> => get<HistoryStatus>("/api/history"),
  marketDataOhlcv: (symbol: string, lookbackDays = 270): Promise<MarketDataResult> =>
    get<MarketDataResult>(
      `/api/market-data/ohlcv?symbol=${encodeURIComponent(symbol)}&lookback_days=${lookbackDays}`,
    ),
  companyInfo: (symbol: string): Promise<CompanyInfoResult> =>
    get<CompanyInfoResult>(`/api/market-data/company-info?symbol=${encodeURIComponent(symbol)}`),
  splits: (symbol: string): Promise<SplitsResult> =>
    get<SplitsResult>(`/api/market-data/splits?symbol=${encodeURIComponent(symbol)}`),
  breadthHistory: (ma: number): Promise<BreadthHistoryResponse> =>
    get<BreadthHistoryResponse>(`/api/breadth/history?ma=${ma}`),
  priceChange: (days: number[], items: { symbol: string; date: IsoDate }[]): Promise<PriceChangeResponse> =>
    post<PriceChangeResponse>("/api/price-change", { days, items }),
  adr: (items: { symbol: string; date: IsoDate }[]): Promise<AdrResponse> => post<AdrResponse>("/api/adr", { items }),
  adrNow: (symbol: string): Promise<AdrNowResponse> => get<AdrNowResponse>(`/api/adr/now?symbol=${encodeURIComponent(symbol)}`),
  extended: (items: { symbol: string; date: IsoDate; exit: IsoDate | null }[]): Promise<ExtendedResponse> =>
    post<ExtendedResponse>("/api/extended", { items }),
  extendedNow: (symbol: string): Promise<ExtendedNowResponse> =>
    get<ExtendedNowResponse>(`/api/extended/now?symbol=${encodeURIComponent(symbol)}`),
  journal: (): Promise<JournalResponse> => get<JournalResponse>("/api/journal"),
  /** Null back means that left the entry empty, and it was removed. */
  saveJournalEntry: (key: string, tags: string[], note: string): Promise<JournalEntry | null> =>
    put<JournalEntry | null>("/api/journal/entry", { key, tags, note }),
  // Changes to the tags and groups: each returns the whole journal as it
  // now stands.
  addJournalTag: (group: string, name: string, color = "", meaning = ""): Promise<JournalResponse> =>
    send<JournalResponse>("POST", "/api/journal/tags", { group, name, color, meaning }),
  updateJournalTag: (id: string, patch: JournalTagPatch): Promise<JournalResponse> =>
    send<JournalResponse>("PATCH", `/api/journal/tags/${encodeURIComponent(id)}`, patch),
  deleteJournalTag: (id: string): Promise<JournalResponse> =>
    send<JournalResponse>("DELETE", `/api/journal/tags/${encodeURIComponent(id)}`),
  mergeJournalTag: (id: string, into: string): Promise<JournalResponse> =>
    send<JournalResponse>("POST", `/api/journal/tags/${encodeURIComponent(id)}/merge`, { into }),
  reorderJournalTags: (group: string, ids: string[]): Promise<JournalResponse> =>
    send<JournalResponse>("PUT", `/api/journal/groups/${encodeURIComponent(group)}/order`, { ids }),
  addJournalGroup: (name: string, pick: "one" | "any", hint = ""): Promise<JournalResponse> =>
    send<JournalResponse>("POST", "/api/journal/groups", { name, pick, hint }),
  updateJournalGroup: (id: string, patch: JournalGroupPatch): Promise<JournalResponse> =>
    send<JournalResponse>("PATCH", `/api/journal/groups/${encodeURIComponent(id)}`, patch),
  deleteJournalGroup: (id: string): Promise<JournalResponse> =>
    send<JournalResponse>("DELETE", `/api/journal/groups/${encodeURIComponent(id)}`),
  /** `started` is false when a download is already running -- only one runs
   *  at a time, and the message says which year holds the slot. */
  downloadYear: (year: number): Promise<{ started: boolean; message: string }> =>
    post<{ started: boolean; message: string }>(`/api/history/${year}`),
};

/** The raw cached statement for one year -- meant as a plain link target
 *  (`<a href={rawYearUrl(year)} target="_blank">`), not fetched from here.
 *  The browser's own JSON viewer is the whole UI: view-only by construction,
 *  since there is nothing on the page for a click to edit. */
export const rawYearUrl = (year: number): string => `/api/history/${year}/raw`;

/** A hover preview: the first `limit` trades only, so peeking at a year
 *  never pulls its whole statement across the wire. */
export const previewYear = (year: number, limit = 2): Promise<RawStatement> =>
  get<RawStatement>(`/api/history/${year}/raw?limit=${limit}`);
