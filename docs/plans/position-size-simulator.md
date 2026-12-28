# Plan: Position size simulator

## Goal

Answer "what if I had sized differently?" from my own closed positions. I set
one or more **rules**. Each rule is a set of conditions, the same ones the
Filters popover has (for example ABV/50 ≥ 50%), plus a **size change**:
multiply or divide the quantity by X. The page then shows my total realized
P&L as it was and as it would have been, and where the difference comes from.

Example: "ABV/50 ≥ 50% → ×2" and "ABV/50 < 30% → ÷2". The page shows actual
+$5,643.82 against simulated +$X, with a breakdown of where the difference
comes from. A position that matches several rules takes all their sizes
multiplied together, and the page warns when that happens.

## How the maths works

For each counted position (closed, realized P&L not null, same pool as Stats
and Overview):

- **Size factor `f`.** Each rule has a factor: × X gives X, ÷ X gives
  1 / X. A position's `f` is the **product of the factors of every rule it
  matches**. A position that matches ABV/50 ≥ 50% × 2 and the Breakout tag
  × 1.5 gets `f = 3`, and one that matches × 2 and ÷ 2 gets `f = 1`. A
  position no rule matches keeps `f = 1`. Rule order doesn't change `f`.
- **Simulated P&L.** Every leg's quantity scales by `f`, and prices don't
  change, so the P&L before commission scales by `f` too:
  - Commissions scale with size (default): `sim = f × realized_pnl`.
  - Commissions stay as they were: `sim = f × (realized_pnl − commission) + commission`.
    IBKR's per-share pricing makes scaling the closer default. Fixed commissions are
    the cautious view for small sizes, where the minimum per order applies.
  - Before building this, check the sign and whether `realized_pnl` already
    includes `commission` on a few real positions (the Flex `fifoPnlRealized`
    field should be net of commission).
- **Whole shares (optional).** Round `quantity × f` down to whole shares
  (STK) and scale by `round(q·f) / q` instead of `f`. CFDs can stay fractional.
  Off by default; a toggle.
- **What changes and what doesn't.** This app has no stop prices. 1R is
  the pool's average loss (the R histogram on Stats), and Avg R:R is the
  average win $ ÷ the average loss $. So resizing only some positions moves
  both:
  - **Avg R:R changes.** Wins +$300, −$100 and −$100 give 3.0. Doubling the
    win gives 6.0, and doubling the two losses gives 1.5.
  - **Every R multiple changes,** including positions no rule touched,
    because 1R (the average loss) moves under them.
  - **Win rate stays the same while commissions scale,** because each P&L
    is multiplied by a positive `f`, so no win turns into a loss. With fixed
    commissions it can change. A winner of +$1 after −$2 commission, ÷ 2,
    becomes 1.5 − 2 = −$0.50. A scratch loss of −$0.50, × 2, becomes +$1.
  - **% of cost per position stays the same while commissions scale,**
    because P&L and cost both scale by `f`.
  - Resizing every position by the same X (a rule with no conditions)
    leaves Avg R:R and every R multiple as they were.

  The page shows Avg R:R and win rate as actual against simulated (below),
  so nobody reads a bigger total as a better hit rate.

Positions with nothing realized are left out. **All / Open only / Closed
only** in the header (Closed only by default, as on Stats) can add open
positions, each counted and resized by what it has realized so far. Carry-ins follow the existing table: under Entry date they're
left out (`carry_in=exclude`), under Exit date they count. A carry-in has no
entry date, so it can't match breadth or price-change conditions anyway.

## Rules

- **Factors multiply.** Every rule a position matches applies, so order
  doesn't matter and rules aren't reordered. Each rule card shows how many
  positions it matches, all of them, whatever the other rules match. A rule
  that matches none is greyed, with a note saying so.
- **Overlap warning.** When any position matches two or more rules, the
  page warns about it, because a stacked size is easy to miss:
  - A banner above the results: "12 positions match more than one rule.
    Their sizes multiply: Rules 1 + 2 give ×3 (8 positions), Rules 1 + 3
    give ×1 (4 positions)." Each combination lists its combined factor and
    count. "Show them" unfolds the per-position list, filtered to those.
  - Each rule card that overlaps says so, under its matched count: "8 of
    these also match Rule 2, so they're ×3".
  - The banner turns red when a combined factor reaches ×4 or more, or
    ÷4 or less. That's two × 2 rules stacking, the case most likely to be
    a mistake.
  - No banner when no position matches more than one rule.
- **Conditions = the Filters popover.** Each rule keeps its own
  `PositionFilterValues` and edits them in the existing
  `AdvancedFilters` popover. That component takes plain props and
  callbacks, so a rule's state can drive it without new stores. That gives
  every condition for free: date range, side, asset category, ABV/50 and
  ABV/200 (with Not), journal tags and price change before entry.
- **Hindsight.** Realized P&L was hidden as a condition at first, since you
  can't size a trade by its outcome. It's now allowed, with a warning: see
  Realized P&L as a condition, below.
- **Size change.** A × / ÷ switch, X from 1 to 5 in 0.25 steps (slider plus a
  box), with chips for 1.5, 2 and 3. ÷ 1 or × 1 means the rule changes
  nothing; its card says so.
- **Limits.** Up to 5 rules. A rule with no conditions matches every
  position, so it multiplies with all the others (useful for "everything × 2,
  and ABV/50 < 30% ÷ 2 on top"). Because factors multiply, there's no
  "everything else" rule. For that, give a rule the opposite condition, such
  as ABV/50 with Not.

## What the page shows

1. **Headline:** actual realized P&L, simulated realized P&L, the difference
   in $ and %, and "N of M positions resized".
2. **Risk beside it**, because a bigger total from bigger size isn't free:
   - Max drawdown of cumulative realized P&L, actual vs simulated.
   - Peak capital at work: the largest sum of entry cost (quantity × entry
     price × `f`) on any one day, actual vs simulated.
   - Biggest single loss, actual vs simulated.
   - Avg R:R (average win $ ÷ average loss $), actual vs simulated, and
     the simulated 1R (average loss) next to it.
   - Win rate, actual vs simulated. It differs only with fixed commissions,
     and then the page names the positions that flipped between win and
     loss.
3. **Cumulative realized P&L chart:** actual and simulated lines by exit date,
   with the rule colour marked on the dates where a resized position closed.
   A position several rules sized gets a striped mark.
4. **Breakdown table**, one row per **combination of rules** rather than per
   rule, so each position sits in one row and the rows add up to the total:
   "Rule 1 only", "Rule 2 only", "Rules 1 + 2", and so on, then "Not resized"
   and a total. Combinations no position falls in are left out. Overlap rows
   carry the warning colour. Columns: positions, win rate, actual P&L, size
   (the combined factor), simulated P&L, difference.
5. **R per position**, the Stats histogram (−4R to +10R in 0.5R bars, the
   end bars holding everything past them), with simulated bars filled red
   and green and actual bars as dashed outlines over them.
   - **Which 1R.** A toggle, "Same 1R" or "Each its own 1R":
     - **Same 1R** (default): both are measured in the actual 1R (the
       actual average loss). A position resized ×2 then shows twice its R,
       so the bars move the way the dollars did.
     - **Each its own 1R:** simulated is measured in the simulated average
       loss, the way Stats would show it if this had been the real sizing.
       Positions no rule touched move too, because their 1R moved.
   - The note under the title gives both 1Rs in dollars. A line for each
     gives avg win, avg loss and Avg R:R in R, losses past 2R and wins past
     5R, actual and simulated.
   - % of cost isn't offered here: it doesn't change with size while
     commissions scale, so its two histograms would be the same.
6. **By QQQ market phase · per month**, the Stats section with actual and
   simulated side by side:
   - **Phase and month** as on Stats: the QQQ phase on the day you bought
     (Entry date) or sold (Exit date), in the month of that day. The same
     "On the day" or "As drawn today" toggle, As drawn today by default.
   - **Cards** for All phases and each phase that has positions. Each card
     shows the simulated net and under it "actual +$X · +$Y difference",
     simulated Won and Lost, positions and win rate, and Avg R:R as
     "actual → simulated". Phase counts add up to All phases.
   - **Per month table** for the picked card, one column per month:
     Positions, Actual, Simulated, Difference, Won and Lost (simulated), Win
     rate, Avg R:R (actual → simulated).
   - Clicking a month lists its positions, as on Stats.
7. **Per-position list (folded):** the resized positions with their actual
   P&L, `f` and simulated P&L. A click opens the side panel, as on Stats.

## Where it lives and how data flows

- **New page** `/positions/simulate`, "Positions Simulate" in the nav after
  Positions Stats, with the same header controls: period, Group by, Carry-in
  only.
- **Group by (Entry date | Exit date),** its own setting saved like Stats'
  (`simGroupBy`, Entry date by default, Entry date first in the toggle,
  `groupBy=` always in the URL). It decides:
  - **Which positions are in the period.** Entry date counts what was
    entered in it, so a position entered in December and closed in January
    counts in the year it was entered. Exit date counts what was closed in it.
  - **Carry-ins,** by the existing table: left out under Entry date
    (`carry_in=exclude`), counted under Exit date (`include`), and only
    them with Carry-in only (`only`). A carry-in has no entry date and no
    entry-time readings, so no rule can resize it. The page says how many
    are left out, or that the ones counted can't be resized.
  - **The date the chart, the drawdown and a rule's date range use.**
    Cumulative P&L is plotted by entry date or exit date, and drawdown is
    measured along the same order.
- **Frontend only, no new API.** It reads its own positions feed
  (`positionsFeed()` in `lib/stores.ts`), asked with
  `carryInModeFor(carryInOnly, groupBy)`, like Stats. The breadth series,
  price-change readings and journal are already loaded on the client for
  the filters.
- **One matching engine.** Each rule runs through `applyPositionFilters`, the
  same code as the popover, so "ABV/50 ≥ 50%" means exactly what it means on
  Positions.
- **New `lib/simulate.ts`:** pure functions with no Svelte.
  - `matchRules(pool, rules, ctx)`: for each position, the indexes of the
    rules it matches, from one `applyPositionFilters` run per rule.
  - `simulate(pool, rules, opts)`: per-position `f` (the product), totals,
    the rows per combination, the overlaps for the warning, the cumulative
    series, drawdown and peak capital.
- **Saved and shareable.** The rules are saved in localStorage
  (`ibkr.posSim.rules`) and written to the URL as `rules=` (each rule's
  filter params, as `filterParams` writes them, plus `x=2` or `d=2`). A link
  then opens the same simulation.

## Files

| File | Change |
| --- | --- |
| `frontend/src/lib/simulate.ts` | New: rule type, `matchRules`, `simulate` (overlaps included), URL read/write |
| `frontend/src/lib/stores.ts` | `simRules`, `simCommissions`, `simWholeShares`, `simGroupBy`, `simCarryInOnly`, `simRUnit` (Same 1R / Each its own), `simPhaseView` persisted stores; a `simPositions` feed |
| `frontend/src/routes/positions/simulate/+page.svelte` | New page: header, rule cards, headline, chart, table, list |
| `frontend/src/lib/components/SimRuleCard.svelte` | New: one rule's conditions summary (filter chips), × / ÷ and X, matched count and its overlaps, opens `AdvancedFilters` |
| `frontend/src/lib/components/SimOverlapWarning.svelte` | New: the overlap banner, its combinations and "Show them" |
| `frontend/src/lib/components/AdvancedFilters.svelte` | Optional `warning` on the Realized P&L section, for the hindsight line |
| `frontend/src/lib/components/ReturnHistogram.svelte` | Reused for R per position. Its `base` outlines already draw a second set of bars; give it an `outlineLabel` ("Actual" instead of "before filtering") and let the page pass a simulated 1R. R unit only here. |
| `frontend/src/lib/components/PhaseMonthly.svelte` | Reused for the phase section. New optional `actual` prop (the same positions before resizing): when given, cards add the "actual · difference" line and "actual → simulated" Avg R:R, and the month table adds Actual and Difference rows. The page passes the resized copies (`realized_pnl` replaced by the simulated P&L) as `positions`. |
| `frontend/src/routes/+layout.svelte`, `CommandPalette.svelte` | Nav entry |
| `README.md` | New "Positions Simulate" section: the maths, factors multiply, the overlap warning, what changes (Avg R:R, 1R) and what doesn't |

## Checks

- `npx svelte-check --threshold warning`: 0 errors, nothing new.
- `lib/simulate.ts` has no tests to sit next to (the frontend has no test
  runner). Either add Vitest for this one module, or check it with a short
  script against hand-worked numbers. **Your call.**
- In the browser, with the year on All, Entry date and Closed only:
  - No rules: simulated equals actual (563 positions, +$5,554.99).
  - One rule with no conditions, × 2: simulated is exactly twice actual when
    commissions scale.
  - ABV/50 ≥ 50% × 1: nothing changes, and the card says so.
  - ABV/50 ≥ 50% × 2 plus ABV/50 ≥ 70% × 1.5: positions at 70% or above
    are × 3, the banner counts exactly them, and the table has "Rule 1 only"
    and "Rules 1 + 2" rows that add up to the total. Swapping the two rules'
    order changes nothing.
  - Two × 2 rules that overlap: the banner turns red (× 4).
  - One rule with no conditions, × 2: Avg R:R and win rate equal actual.
    ABV/50 ≥ 50% × 2: Avg R:R moves, and it matches a hand count from that
    rule's wins and losses.
  - Rules that don't overlap: no banner.
  - The matched count for "ABV/50 ≥ 50%" equals what the Positions page shows
    with the same filter.
  - Group by Exit date: the carry-ins count, none is resized, and the
    request has `carry_in=include`. Entry date: `carry_in=exclude`, and the
    count matches Stats under Entry date.
  - R per position, Same 1R: a rule with no conditions × 2 moves every bar
    to twice its R. Each its own 1R: the same rule leaves every bar where it
    was.
  - Phase cards: the phase counts add up to All phases, and with no rules
    every difference is $0 and both sides of Avg R:R are equal.
  - A copied link opens the same rules.

## Open questions

1. **Commissions:** should they scale with size by default, or stay fixed?
2. **Whole shares:** should rounding be on, off by default, or not offered?
3. **Open positions:** leave them out (as planned), or scale their
   unrealized P&L too?
4. **Tests:** add Vitest for `simulate.ts`, or check it with a script?
5. **Warning threshold:** is ×4 / ÷4 the right point for the banner to turn red?

## Decided

- **Overlap:** factors multiply (ABV/50 rule × 2 and Breakout tag × 1.5 give
  × 3), and the page warns whenever a position matches more than one rule.

## What the first build does

Built as its own page, `/positions/simulate`. For the open questions, until
decided otherwise:

1. Commissions scale with size by default; **Stay fixed** is the switch.
2. Whole shares: not offered yet. Quantities aren't rounded.
3. Open positions: Closed only by default; **All / Open only** add them, by
   what they have realized so far, held up to today for peak capital.
4. Tests: no Vitest. `simulate.ts` and `simRules.ts` were bundled and checked
   with a script against the real positions (563 closed, +$5,554.99): no rules
   gives the actual total; one rule ×2 on everything gives twice it with the
   same Avg R:R and win rate; overlaps give ×3, the combinations add up to the
   total, and the order of the rules doesn't matter; fixed commissions give
   2 × gross + commission; the rules link round-trips.
5. The banner turns red at ×4 / ÷4.

The positions list is the Positions table (PositionsBrowser) with Size,
Simulated and Difference pinned after Realized P&L, simulated day totals,
and a Simulation box at the top of the side panel.

## Exclude

A rule's size can also be **Exclude**: × 0, the trades never taken. It
wins any overlap (anything × 0 is 0); the banner says so and is grey when
every overlap excludes. An excluded position's P&L and commission are $0
and it drops out of the simulated counts (win rate, Avg R:R, 1R, the R
histogram, the phase cards), not counted as a $0 trade; the actual side
keeps it. The Excluded tile replaces Resized while an Exclude rule is on,
and the table keeps excluded positions listed with Excluded as their size.

## Realized P&L as a condition

A rule can pick positions by realized P&L, to ask what some trades cost
("without my losses over $250"). It matches on the actual P&L, not the
simulated one. The popover's section says it uses hindsight; a rule with it
set gets a Hindsight badge, an amber chip and a line; a banner names those
rules and the Simulated realized tile says "with hindsight", unless the rule
is at ×1. The condition is saved with the rule and goes into its link. QQQ
phase As drawn today is hindsight too, but isn't flagged.

## Turning rules off

Each rule card has a switch. Off, the card folds to one line (conditions and
size) and the rule matches nothing, so it's out of the totals, overlaps and
banners; it keeps its number, colour and place in the 5. Saved with the rule
(`on`; rules saved before this are on) and in the link as `off=1`. The Rules
heading counts the ones on and turns them all on or off.

## Not in this plan

- Finding the best X automatically (a sweep over X). Total P&L is linear in X
  for one rule, so this matters only once drawdown or capital limits come in.
- Sizing by account equity or by risk per trade (for example "risk 1% of the
  account"), which needs a stop price for every position.
