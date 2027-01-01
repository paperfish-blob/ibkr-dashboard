"""Data model shared by both sources and the API layer.

RealizedTrade carries more fields than v1 renders (commission, symbol,
asset category) so the per-symbol table and gross/net split can be added
without touching the Flex parser.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, computed_field

TodaySource = Literal["gateway", "flex", "none"]


class RealizedTrade(BaseModel):
    """One execution from a Flex Activity statement -- opening or closing.

    An opening trade (one that opened or added to a position) carries
    realized_pnl=0; see is_realizing. Both kinds are kept so the
    transaction ledger can show every execution, matching IBKR's own apps.

    trade_time/trade_price/trade_money/order_type/notes_codes/exchange are
    only populated when the Flex Query includes those fields -- they default
    to blank rather than erroring, so an older or smaller query still works.
    """

    symbol: str
    trade_date: date
    realized_pnl: Decimal  # fifoPnlRealized exactly as Flex reports it -- gross
    commission: Decimal = Decimal(0)
    currency: str = "USD"
    asset_category: str = ""
    quantity: Decimal = Decimal(0)
    buy_sell: str = ""
    trade_time: str = ""  # "HH:MM:SS", local to the statement
    trade_price: Decimal | None = None
    trade_money: Decimal | None = None  # gross amount, price * quantity
    order_type: str = ""
    notes_codes: str = ""  # e.g. "O", "C", "P" -- opening/closing/partial
    exchange: str = ""
    ib_order_id: str = ""  # shared by every execution that filled one order

    @computed_field  # type: ignore[prop-decorator]
    @property
    def net_pnl(self) -> Decimal:
        """realized_pnl (fifoPnlRealized) after commission, for anyone who
        wants a commission-inclusive figure. NOT what the dashboard uses for
        its totals: checked against a real account's whole-statement total,
        gross (realized_pnl) matched Client Portal's own YTD figure to
        within $1.16 (explained by a few trades outside the fetched date
        range) while net was off by $371 -- IBKR's own "Realized P&L" is
        gross, with commission shown as a separate line, not netted in."""
        return self.realized_pnl + self.commission

    @computed_field  # type: ignore[prop-decorator]
    @property
    def is_realizing(self) -> bool:
        """False for a trade that only opened or added to a position --
        fifoPnlRealized is exactly 0 for those. The transaction ledger's
        "Realized only" filter is this flag."""
        return self.realized_pnl != 0


class FlexResult(BaseModel):
    """Outcome of a Flex fetch. `ok` false means we have a real error to show
    rather than a silently-zero P&L (an expired token is the common case)."""

    ok: bool
    trades: list[RealizedTrade] = []
    fetched_at: datetime | None = None
    account_id: str = ""
    error: str = ""


class GatewayState(BaseModel):
    """Latest values from the reqPnL subscription, or a reason we have none."""

    connected: bool = False
    realized_pnl: Decimal | None = None
    unrealized_pnl: Decimal | None = None
    daily_pnl: Decimal | None = None
    account: str = ""
    updated_at: datetime | None = None
    error: str = ""


class CumulativePoint(BaseModel):
    date: date
    realized_pnl: Decimal  # that day's realized P&L (gross -- see net_pnl)
    cumulative: Decimal  # running total through that day
    trade_count: int = 0  # executions that day, opens and closes alike


class DayGroup(BaseModel):
    """One day's worth of trades, for the transaction ledger view."""

    date: date
    total_pnl: Decimal  # gross -- see RealizedTrade.net_pnl
    trades: list[RealizedTrade]


class TransactionsResponse(BaseModel):
    """What GET /api/transactions returns."""

    total_realized: Decimal
    trade_count: int
    from_date: date | None
    to_date: date | None
    days: list[DayGroup]  # newest day first
    flex_ok: bool
    flex_error: str = ""
    flex_fetched_at: datetime | None = None
    account_id: str = ""
    period: str = "all"
    years_covered: list[int] = []


class PositionLeg(BaseModel):
    """One order's contribution to a position -- entry (added to it) or exit
    (reduced it). Already collapsed across that order's partial fills, the
    same as the transaction ledger's "Group fills" view. quantity is always
    a positive magnitude; direction lives on the parent Position."""

    trade_date: date
    trade_time: str
    buy_sell: str
    price: Decimal | None
    quantity: Decimal
    fill_count: int
    realized_pnl: Decimal
    commission: Decimal
    # "" when every fill in this leg shares one order, or when the Flex
    # Query omits IB Order ID; a leg only ever spans one order, so this is
    # never ambiguous the way it would be at the Position level.
    ib_order_id: str = ""
    # Share of the position's total size this exit accounts for. Exit legs
    # only -- an entry leg is part of *opening* the size, not closing it.
    pct_of_position: Decimal | None = None


class Position(BaseModel):
    """One round trip: a symbol's net quantity moving away from zero and
    (usually) back. See positions.build_positions for how trades are split
    into these."""

    symbol: str
    asset_category: str
    currency: str
    direction: Literal["long", "short"]
    is_open: bool
    # True when the very first trade we see for this symbol already closes
    # something (realized_pnl != 0) -- the opening trade happened before the
    # fetched date range, so open_date/open_time/entry_price are unknown
    # rather than guessed.
    is_carry_in: bool
    open_date: date | None
    open_time: str
    entry_price: Decimal | None
    quantity: Decimal  # position size -- see positions.py for open/closed semantics
    exit_date: date | None
    exit_count: int
    realized_pnl: Decimal | None  # None while open with nothing realized yet
    commission: Decimal  # summed across every entry and exit leg
    entry_legs: list[PositionLeg]
    exit_legs: list[PositionLeg]


class PositionsResponse(BaseModel):
    """What GET /api/positions returns."""

    positions: list[Position]  # most recent activity first
    # Carry-ins in the period before the request's carry_in filter, so a
    # page can say how many there are whichever it asked for.
    carry_in_count: int = 0
    flex_ok: bool
    flex_error: str = ""
    flex_fetched_at: datetime | None = None
    account_id: str = ""
    period: str = "all"
    years_covered: list[int] = []


class OHLCVBar(BaseModel):
    """One daily price bar. Plain float, not Decimal -- this is chart display
    data with no accounting precision requirement, and matches the market-data
    service's own numeric type as-is rather than round-tripping through a
    string for no benefit."""

    time: date
    open: float
    high: float
    low: float
    close: float
    volume: int


class MarketDataResult(BaseModel):
    """What GET /api/market-data/ohlcv returns. `ok=False` is the normal
    state for a symbol Yahoo Finance doesn't recognize -- see
    sources/market_data.py."""

    ok: bool
    symbol: str = ""  # the plain ticker actually queried, after CFD-suffix stripping
    bars: list[OHLCVBar] = []
    error: str = ""


class StockSplit(BaseModel):
    """One forward or reverse split. `ratio` is yfinance's own convention --
    3.0 for a 3-for-1 forward split (1 old share becomes 3), 0.1 for a
    1-for-10 reverse split -- so a pre-split price divides by the product of
    every split's ratio dated after it to land on today's adjusted scale."""

    date: date
    ratio: float


class SplitsResult(BaseModel):
    """What GET /api/market-data/splits returns. `ok=False` is the normal
    state for a symbol Yahoo Finance doesn't recognize -- see
    sources/market_data.py."""

    ok: bool
    symbol: str = ""  # the plain ticker actually queried, after CFD-suffix stripping
    splits: list[StockSplit] = []
    error: str = ""


class CompanyInfoResult(BaseModel):
    """What GET /api/market-data/company-info returns. `ok=False` is the
    normal state for a symbol Finviz doesn't cover -- see
    sources/company_info.py."""

    ok: bool
    symbol: str = ""  # the plain ticker actually queried, after CFD-suffix stripping
    sector: str = ""
    industry: str = ""
    error: str = ""


class PnLResponse(BaseModel):
    """What GET /api/pnl returns."""

    headline: Decimal
    today: Decimal
    currency: str
    today_source: TodaySource
    series: list[CumulativePoint]
    trade_count: int
    gateway: GatewayState
    flex_ok: bool
    flex_error: str = ""
    flex_fetched_at: datetime | None = None
    account_id: str = ""
    # Set when the statement spans more than one currency; summing across
    # currencies would be meaningless, so we say so instead of guessing at FX.
    currency_warning: str = ""
    # Which calendar years this figure actually covers. "All" only merges the
    # years already downloaded, so the UI must be able to say so rather than
    # present a partial multi-year total as a complete one.
    period: str = "all"
    years_covered: list[int] = []


class BreadthPoint(BaseModel):
    """One session's reading: `above` of `total` stocks closed above their
    N-day simple moving average, `pct` the same as a percentage (1 dp)."""

    date: date
    pct: float
    above: int
    total: int


class BreadthHistoryResponse(BaseModel):
    """What GET /api/breadth/history returns. `ok=False` with no points is
    the normal state when the close parquet can't be found or read -- the
    strips say so rather than the page failing. `as_of` is the last session
    in that parquet, which can trail the market (another project refreshes
    it)."""

    ok: bool
    ma: int
    as_of: date | None = None
    points: list[BreadthPoint] = []
    error: str = ""


class PriceChangeItem(BaseModel):
    """One position to measure: its symbol (as IBKR writes it, e.g. "AMATn")
    and its entry day."""

    symbol: str
    date: date


class PriceChangeRequest(BaseModel):
    """What POST /api/price-change takes: the trading-day counts to measure
    over (1-252) and the positions to measure."""

    days: list[int] = Field(min_length=1, max_length=8)
    items: list[PriceChangeItem] = Field(max_length=5000)


class PriceChangeResponse(BaseModel):
    """`values[i][j]`: items[i]'s % change (1 dp) over days[j] trading days
    up to the close before its entry -- None when the symbol isn't in the
    close data or has fewer sessions than that before the entry. `ok=False`
    when the close parquet can't be found or read."""

    ok: bool
    days: list[int]
    as_of: date | None = None
    values: list[list[float | None]] = []
    error: str = ""


class AdrItem(BaseModel):
    """One position to measure: its symbol as IBKR writes it, and its entry
    day."""

    symbol: str
    date: date


class AdrRequest(BaseModel):
    """What POST /api/adr takes."""

    items: list[AdrItem] = Field(max_length=5000)


class AdrResponse(BaseModel):
    """`values[i]`: items[i]'s average daily range % over the `days` trading
    days before its entry day -- None when Yahoo has no such history.
    `failed` are the symbols Yahoo couldn't be asked about this time: their
    None means "not known yet", so they're worth asking for again."""

    days: int
    values: list[float | None] = []
    failed: list[str] = []


class AdrNowResponse(BaseModel):
    """What GET /api/adr/now returns: the same over the last finished
    sessions, up to `as_of`."""

    ok: bool
    value: float | None = None
    as_of: date | None = None
    error: str = ""


class ExtendedItem(AdrItem):
    """One position to measure: also the day it was closed, None while it's
    open."""

    exit: date | None = None


class ExtendedRequest(BaseModel):
    """What POST /api/extended takes."""

    items: list[ExtendedItem] = Field(max_length=5000)


class ExtendedDay(BaseModel):
    """How extended a stock was on one day: `above_pct` is % above its 50-day
    average (negative below it), `atr_pct` its normal daily swing as a % of
    price, and `multiple` the first over the second. `climax`: the chart's
    "C"."""

    day: date
    multiple: float
    above_pct: float
    atr_pct: float
    climax: bool


class ExtendedEntry(BaseModel):
    """`before`: the last session before the entry. `peak`: the highest day
    from entry to exit, None before there is one."""

    before: ExtendedDay
    peak: ExtendedDay | None = None


class ExtendedResponse(BaseModel):
    """`values[i]` is items[i]'s, None when Yahoo has no such history; for
    the symbols in `failed` it isn't known yet, as in AdrResponse."""

    values: list[ExtendedEntry | None] = []
    failed: list[str] = []


class ExtendedNowResponse(BaseModel):
    """What GET /api/extended/now returns: the last day's reading."""

    ok: bool
    value: ExtendedDay | None = None
    error: str = ""


class BreadthStatus(BaseModel):
    """What GET /api/breadth/status returns."""

    source_path: str
    found: bool
    start: date
    as_of: date | None = None
    tickers: int = 0
    computed_at: datetime | None = None
    error: str = ""


class JournalTag(BaseModel):
    """One tag a position's journal can carry, e.g. Breakout. `id` is what
    entries store: "t" and a number from the journal's counter, never
    reused and never derived from the name or group -- so a tag can be
    renamed or moved and every position that has it keeps it. An archived
    tag isn't offered on new positions but stays on the ones that have it."""

    id: str
    name: str
    color: str = ""
    meaning: str = ""
    archived: bool = False


class JournalGroup(BaseModel):
    """A row of tags in the Journal card -- Setup, Mistakes, Plan. `id` is
    "g" and a number, like a tag's. `pick`: "one" allows a single tag from
    the group per position, "any" several. A pick-one group with a `hint`
    ("followed it?") shows its tags as a row of buttons with the hint
    beside it, rather than as chips."""

    id: str
    name: str
    pick: Literal["one", "any"]
    hint: str = ""
    tags: list[JournalTag]


class JournalEntry(BaseModel):
    """What one position's journal holds: its tag ids and a free-text note."""

    tags: list[str] = []
    note: str = ""
    updated_at: datetime | None = None


class JournalData(BaseModel):
    """The groups, and the entries keyed by position key --
    symbol|direction|open date|open time, see the frontend's journalKey."""

    groups: list[JournalGroup]
    entries: dict[str, JournalEntry]


class JournalResponse(JournalData):
    """What GET /api/journal (and every change to the tags) returns, plus
    the colours a tag can take."""

    palette: list[str] = []


class JournalFile(JournalData):
    """data/journal.json as stored, with the numbers the next new tag and
    group take (t<next_tag>, g<next_group>)."""

    version: int
    next_tag: int
    next_group: int


class JournalEntryRequest(BaseModel):
    """What PUT /api/journal/entry takes. No tags and a blank note deletes
    the entry."""

    key: str = Field(min_length=1, max_length=200)
    tags: list[str] = Field(default=[], max_length=50)
    note: str = Field(default="", max_length=20000)


class JournalTagRequest(BaseModel):
    """What POST /api/journal/tags takes: a new tag for one group. A blank
    colour picks one the group isn't using yet."""

    group: str
    name: str = Field(min_length=1, max_length=40)
    color: str = ""
    meaning: str = Field(default="", max_length=120)


class JournalTagUpdate(BaseModel):
    """What PATCH /api/journal/tags/{id} takes: only the fields given change.
    `group` moves the tag to another group."""

    name: str | None = Field(default=None, min_length=1, max_length=40)
    color: str | None = None
    meaning: str | None = Field(default=None, max_length=120)
    group: str | None = None
    archived: bool | None = None


class JournalMergeRequest(BaseModel):
    """What POST /api/journal/tags/{id}/merge takes: the tag of the same
    group to fold it into."""

    into: str


class JournalOrderRequest(BaseModel):
    """What PUT /api/journal/groups/{id}/order takes: all of the group's tag
    ids, in their new order."""

    ids: list[str] = Field(max_length=200)


class JournalGroupRequest(BaseModel):
    """What POST /api/journal/groups takes."""

    name: str = Field(min_length=1, max_length=30)
    pick: Literal["one", "any"] = "any"
    hint: str = Field(default="", max_length=40)


class JournalGroupUpdate(BaseModel):
    """What PATCH /api/journal/groups/{id} takes: only the fields given change."""

    name: str | None = Field(default=None, min_length=1, max_length=30)
    pick: Literal["one", "any"] | None = None
    hint: str | None = Field(default=None, max_length=40)
