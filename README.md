# Broad-Demand Cap Ladder

[![Make.fun competition](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![Rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Namskuy/pumpfun-dec15/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![Reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Namskuy/pumpfun-dec15/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

A deterministic paper-trading bot for the Make.fun campaign
[Pump.fun 6H Paper Sprint (Dec 15)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
(pumpfun-replay/v2, 10 SOL paper capital, ranked by net PnL,
guardrails: round trips of at least 0.01 SOL on at least 20 mints
and max drawdown at most 50%).

## Strategy

The per-batch order cap is 1% of a coin's real SOL reserve, per
reply. One order is tiny; the same cap-sized order repeated every
batch while broad demand persists builds a real position, and
selling back in split chunks in a single reply avoids paying the
curve's price impact on the whole position at once.

1. **Broad-demand gate.** New entries need a deep reserve (at
   least 8 SOL real), strong recent buy inflow (at least 8 SOL and
   40% of reserve over 120 slots), at least 10 distinct buyers, no
   single buyer dominating, a price already 1.3–6x create, and no
   bundled creator position (creator's first-slots buy at most
   6 SOL, no creator dump).
2. **Cap ladder adds.** Every batch, add ~95% of the cap while
   demand persists and price holds near its peak and at or above
   average entry. The per-mint budget starts at 18% of equity and
   pyramids with the position's gain, so losers stay cheap and
   winners can compound.
3. **Staged harvest and split exits.** Above 2.2x average entry,
   harvest 15% of tokens at a time in split chunks. Stops, a
   per-mint loss cap, creator-dump detection and stall exits all
   sell in split chunks in one reply. One entry per mint, ever:
   re-entries bled in every sweep.
4. **Equity circuit breaker.** Below 80% of peak equity, no new
   entries (adds only to proven winners); below 64%, flatten.
5. **Breadth sleeve.** A paced sleeve of 0.012 SOL round trips
   guarantees the 20-mint guardrail (target 26) without fee death.

## Dev result

Official kit `grade-local --driver process` on the house dev
window (the same dataset as the Dec 14 campaign, where our
one-shot young-coin rider made +0.337 SOL):

- Net PnL **+2.888 SOL** (return +28.9%), max drawdown 23.5%
- 913 fills, 98 coins, 98 counted round-trip mints (guardrail met)
- 90% interval −3.18 .. +10.56 SOL; net at 2x fees +0.82 SOL
- Run twice: exit 0, byte-identical action log

The final is a fresh 6-hour window, so the dev figure does not
carry; what transfers is the mechanism. Full sweep record and
honest risks are in [FUNNEL.md](FUNNEL.md).

## Layout

- `main.ts` — the whole bot: a fresh, self-contained
  agent-fun/replay/v2 protocol implementation plus the strategy.
  No network, no RNG, no dependencies beyond Node 22.
- `FUNNEL.md` — every variant graded and what it taught.
- `LICENSE` — MIT.
