---
name: reduce-drawdown
description: Work out from the user's own closed positions what would have reduced their drawdown, by testing rules such as a daily limit on new trades, half size after a cold streak, no shorts, or only buying in a healthy market. Use when the user asks how to reduce or control drawdown, what caused one, whether to trade smaller after losses, how many trades a day to take, or how to size positions, for one year, several, or all.
argument-hint: "[all | 2026 | 2025-2026 | 2026-01-01..2026-06-30] [account size]"
---

# Reduce drawdown

Find what would have made the drawdown smaller, check it isn't luck, and
recommend as few rules as do the job. Everything is read-only.

Request: $ARGUMENTS

## 1. Run the analysis

From the project root:

```bash
uv run python .claude/skills/reduce-drawdown/scripts/analyze.py 2025-2026 --capital 20000
```

- **Period:** the years the user names, by entry date. None named: `all`.
- **`--capital`:** only when the user has given an account size. The app
  doesn't store one, so never guess it.
- **Can't reach localhost:9001:** start
  `uv run uvicorn ibkr_pnl.server:app --port 9001` in the background, run
  again, and stop it at the end. Leave a server that was already running
  alone. Its first request can take up to a minute while IBKR prepares this
  year's statement.

It prints what happened, the best rule of each kind, mixes, runners-up, and
Positions Simulate links with the figures the page should show. Use its
numbers; don't work them out again by hand.

Only when the question needs more, call this project's own API (`GET
/api/positions`, `/api/pnl`, `/api/market-data/ohlcv`,
`/api/breadth/history`, `/api/journal`). Don't change the journal, download
years, place trades, or call another project's API.

## 2. Judge the rules

- **Every check has to pass** (the "Passes" column). Say plainly which one
  failed for a rule the user asked about.
- **Prefer fewer rules.** Add one only if it cuts clearly more, and treat a
  mix whose extra rule fails alone as weaker evidence.
- **Don't trust exact settings.** If "0–1 of last 8", "of 10" and "of 12"
  all work, the finding is "trade smaller after a bad run". Pick a middle
  one. When the best setting changes with the period, run `all` too and
  prefer one that passes in both.
- **Compare with half size on everything.** It always halves the drawdown
  and the profit. A rule is worth having if it gives up less profit for what
  it cuts.
- **A higher P&L isn't the goal** and is the least likely part to repeat.
  Report it, don't sell it.

Things the script can't test, to mention only if they matter here: fixed-%
risk per trade (planned stops aren't recorded), open losses, financing
charges, and cutting losses sooner.

## 3. Answer

Short and in plain words, in this order:

1. **The recommendation** in one or two sentences, with the drawdown before
   and after.
2. **What caused it:** two or three facts from the deepest falls and groups.
3. **A table** of what they did, half size on everything, and the two to
   four rules or mixes worth considering: max drawdown, cut, P&L.
4. **How far to trust it:** these rules were found on the same trades they're
   tested on, so expect less; plus whatever is weak here, such as profit that
   depends on five trades, or few trades changed.
5. **The Positions Simulate link** for the recommendation, and the figures
   the page should show. Say that the page books each trade on its entry day,
   so its drawdown differs from the table. Rules using the QQQ EMA have no
   link, because the page doesn't have them.

Pass on any warning the script printed. If no account size was given, the
cuts are relative; offer to redo it in % of the account if they share one.
Call it what would have happened, not advice about what will.
