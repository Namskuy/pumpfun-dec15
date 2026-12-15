# FUNNEL — Pump.fun 6H Paper Sprint (Dec 15)

Campaign: `u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815`
(Trading, pumpfun-replay/v2, ranked by net_pnl; capital 10 SOL;
max 5 open positions; buy cap 100 bps of real reserve per reply;
latency 2 slots; guardrails: round trip ≥ 0.01 SOL on ≥ 20
distinct mints AND max drawdown ≤ 50%; top 10 paid from $2;
Force_Last; deadline 2026-12-17T10:40Z, final is a FRESH 6h
window starting at the deadline — dev score does not carry).
Dev dataset sha256 `b661ceee…` is the same house 24h window as
the Dec 14 campaign, so results are directly comparable: our
Dec 14 one-shot young-coin rider made **+0.337 SOL** there, while
the Dec 15 dev board's ladder bots made +131.23 / +33.28 /
+21.69 SOL (fills 2056 / 874 / 627) and #4 only +1.54.

**No Antigravity verdict:** quota exhausted until ~22 Dec
(429 RESOURCE_EXHAUSTED, LESSONS.md §14). No Antigravity strategy
discussion or mock judging was run and none is claimed. Judged
against the brief, the board leaders' stated mechanisms,
LESSONS.md and the Dec 14 funnel. No Gemini/GLM/Dahl used.
Bismillah at the start of the work.

## Shipped strategy — Broad-Demand Cap Ladder

Fresh code (own protocol implementation, no vendored SDK, not a
copy of any earlier bot). The buy cap binds per reply, not per
position: cap-sized adds every batch while broad demand persists
build a real position, and sells split into chunks in ONE reply
(the cap does not bind sells) cut curve price impact without
waiting slots while price gaps away.

- **Gate:** age 30–2500 slots, ≥40 trades, real reserve 8–65 SOL,
  price 1.3–6x create, buy inflow over 120 slots ≥ max(8 SOL,
  40% of reserve), ≥10 distinct buyers, buy share ≥58%, one
  buyer ≤45% of inflow, creator's first-slots buy ≤6 SOL and no
  creator dump (a single creator sell draining >15% of reserve;
  small early creator sells are normal and allowed).
- **Ladder:** add 95% of cap every batch while 60-slot demand
  holds (buy share ≥55%, ≥5 buyers), price ≥90% of peak and ≥
  average entry. Budget starts at 18% of equity and pyramids
  with gain² (cap 150% of equity): losers stay cheap, winners
  compound. One entry per mint ever.
- **Exits:** staged harvest of 15% of tokens (split chunks)
  above 2.2x average entry; 25% stop vs average entry; per-mint
  loss cap 4% of equity; creator-dump / sell-flood cut; stall
  1500 slots; max hold 6000. All exits sell split in one reply;
  dust tails are sent whole once so they cannot block a slot.
- **Circuit breaker:** below 80% of peak equity no new entries
  (adds only to positions already >1.5x); below 64% flatten.
- **Breadth sleeve:** paced 0.012 SOL round trips to 26 counted
  mints (main entries usually cover this many times over).

**ONE original twist:** gain-pyramided budget with a one-entry
rule and an equity circuit breaker — size is earned by a
position already in profit, never averaged into a loser, a mint
is never re-entered, and the whole book stops opening new risk
after a 20% peak-to-trough fall. The board leaders ladder
indiscriminately and accept ~20% drawdown; this bot ladders
only into proven demand and proven profit.

**Dimension beating yesterday's best:** dev net PnL itself, on
the identical dev window: **+2.888 SOL vs Dec 14's +0.337**
(8.6x), with net at 2x fees +0.82 (Dec 14: +0.30). Honest
counterpoint: Dec 14's 90% interval was entirely above zero
(+0.03..+0.75) and ours is not (−3.18..+10.56); ex-top-3 ours
is −3.50 vs Dec 14's +0.005. This is a tail strategy: it trades
interval safety for the multi-SOL outcomes the top-10 places
require.

## Shipped dev result (official grade-local, --driver process)

Node 24.22.1 locally (grader image: Node 22.23.4). Run twice on
the shipped code: exit 0 both times, byte-identical action log
`7d13e8b9e47ab962d61655e78cc0906fc0e4b25e472f1c182c2534d08ad22222`,
L1 reproduced.

- Net PnL **+2.887863 SOL** (return +28.88%), max DD 23.53%
- 913 fills, 98 coins, 175 round trips, win rate 13.7%
- Guardrails compliant: 98 counted mints (≥20), DD ≤ 50%
- 90% interval −3.178 .. +10.561 SOL; ex-top-3 −3.496 SOL
- Fees 1.9557 curve + 0.0978 tx SOL; net at 2x fees +0.823 SOL
- Top coins +2.829 / +2.320 / +1.235 SOL; worst −0.623 SOL
- Stress (`--stress 8`): median −1.97, p10 −2.70, p90 −0.65 SOL;
  8 of 8 rebuilt copies lost money and the dev score is above
  all 8. Block surrogates break individual coin trajectories,
  which a demand-momentum ladder depends on, so this is not a
  forecast — but it is recorded honestly: the dev score leans
  hard on this window's particular runners.

## Funnel (every variant graded, in order; net SOL)

Stage A — first ladder, gate and sizing lessons:

| Variant | Net | DD | Lesson |
|---------|-----|----|--------|
| v1 ladder, exp 35%, harvest>budget | −0.225 | 2.3% | dust tails blocked all 5 slots: 223,039 rejected sells, only 8 mints |
| v2 dust-tail fix | −3.035 | 30.4% | rotation works; gate buys tops, ladder feeds losers |
| v3 strict gate, exp 60%, max 3 main | −2.869 | 44.8% | one +1.29 winner, one −3.37 creator-dump rug |
| v4 split exits, pyramid adds | −3.091 | 43.8% | exit speed is not the leak; entry quality is |
| v5 creator-buy gate, exp 18% pyramid | −2.787 | 41.6% | winners appear (+2.05/+1.35) but 126 mints bleed fees |
| exposure 10% / 25% | −2.483 / −2.730 | 33/30% | path-dependent; 18% kept |
| gate buyers 16 / 6 | −2.457 / −2.913 | ~42% | buyer count alone is weak |
| young-coin gate (age≤600, mult≤2.5) | −2.815 | 30.4% | early ≠ good without the pace clock |
| young2 (age≤1200, mult≤3.5) | −2.757 | 31.3% | same |
| tight stop 15% / wide stop 40% | −2.506 / −2.808 | 37/42% | stop width second-order |
| buy slippage 500 / 1000 / 10000 | −2.536 / −2.492 / −2.787 | ~39% | 3000 kept (plateau) |
| adds every 15 slots | −3.832 | 38.9% | slow ladder = dead ladder |
| max main 2 / 5 | −2.787 / −2.787 | 41.6% | never binds; churn is sequential |
| buy-share gate 70% | −2.630 | 30.8% | fewer mints (75), still negative |
| flow gate 4 SOL/20% reserve | −1.963 | 41.3% | inflow strength is the real gate |
| flow 6/30% · 8/40% | −2.142 · −1.888 | ~41% | stronger flow keeps helping |
| flow 4 + share 65% · window 60 | −2.113 · −2.664 | 35/42% | 120-slot window kept |
| early gate (age 0, win 30) | −3.084 | 31.0% | chasing the first spike loses |
| adds every batch (addEvery 1) | −1.090 | 35.7% | **biggest single lever** |
| addEvery 1 + flow 8/40% | **+0.007** | 34.7% | first positive |
| addEvery 1 + exposure 10% / 30% | −2.140 / −2.571 | 32/30% | 18% is a real plateau point |

Stage B — harvest, gate shape, circuit breaker:

| Variant | Net | DD | Lesson |
|---------|-----|----|--------|
| staged harvest ≥1.35x, 20% chunks | −0.245 | 31.3% | harvesting too early caps winners |
| harvest ≥1.2x / ≥1.6x / never | −0.833 / +0.108 / +0.007 | ~34% | later harvest wins |
| harvest chunk 10% / 35% | +0.342 / +0.222 | 32% | small chunks |
| harvest every 2 / 12 slots | −0.291 / +0.163 | 33% | every 5 kept |
| trail arm/drop variants | +0.342 (no-op) | 32.7% | trail never binds: avg entry chases price |
| stop 15%+lossCap 2.5% / stop 35% | −1.030 / +0.261 | 39/33% | 25% stop kept |
| mult cap 4 / 9 | −1.928 / +0.125 | 30/33% | winners enter already up 4–6x |
| real reserve ≥8 | +0.570 | 32.4% | depth gate helps |
| real ≥12 / ≥16 | −1.885 / −0.186 | 30/32% | 8 is the plateau, not a peak to chase |
| age ≤1200 / ≤6000 | +0.361 / +0.143 | 34/33% | 2500 kept |
| exposure 14% / 22% | −1.150 / −1.715 | 38/30% | 18% confirmed from both sides |
| add buy-share 65% / 45% | −2.378 / +0.352 | 39/33% | adds must stay easy |
| Dec14-rider-shaped gate, this machinery | −2.982 | 30.7% | rider needs its pace clock; not portable |
| derisk 85% / 90% of peak | −0.247 / +0.364 | 15.7/10.4% | breaker trades tail for safety |
| **one entry/mint + cooldown 2000** | **+1.211** | 32.9% | **re-entries were a major bleed** |
| one entry only / cooldown 1000 only | +1.202 / +0.911 | 33% | the one-entry rule is the active part |
| derisk 82% / 86% / 78% (on one-entry) | +3.145 / −0.052 / +2.407 | 22/14/26% | 86% stops before the winners; 80% ships as plateau centre |
| flow 6/30% · 12/55% · buyers 14 | +2.502 · +2.330 · +2.408 | ~24% | gate plateau confirmed |
| harvest ≥1.4x / ≥2.0x / ≥2.5x | +2.537 / +2.742 / +2.888 | ~24% | let winners run longer |
| gate window 90 / 180 | +2.210 / +1.769 | 25/24% | 120 kept |
| exposure 20% | −0.694 | 20.2% | cliff above 18%: cash starvation |
| **SHIPS: harvest ≥2.2x, 15% chunks** | **+2.888** | **23.5%** | plateau centre of the harvest sweep |
| stop 30% / 20% · lossCap 6% | +2.847 / +2.914 / +2.455 | ~24% | shipped exits are on a plateau |

## Honest risks

- **Tail dependence:** top-3 coins are +6.38 of the +2.89 net;
  ex-top-3 is −3.50 and the 90% interval low is −3.18. In a
  fresh 6h window with no coin passing the gate and running,
  this can plausibly finish negative; the Dec 14 rider was the
  safer shape and this bot deliberately is not.
- **Dev is 24h, final is 6h:** fewer coins, fewer chances for a
  runner, and the circuit breaker can stop new entries early
  after a −20% peak fall (by design: it caps the left tail at
  the cost of recovery chances). Breadth pacing targets 26
  counted mints by ~66k elapsed slots and main entries alone
  counted 98 on dev, so the guardrail has wide margin.
- **Drawdown:** 23.5% on dev, breaker flattens at −36% of peak;
  a single-slot creator dump on a pyramided winner can gap past
  the loss cap (observed worst coin −0.62 SOL on dev), but the
  50% guardrail has substantial headroom.
- **Fees:** 913 fills cost 2.05 SOL all-in on dev; net at 2x
  fees is still +0.82, so the edge is not a fee artefact.
- Parameter plateaus were preferred over peaks (exposure 18%,
  flow 8/40%, derisk 80%, harvest 2.2x/15% all sit between
  worse neighbours), but path dependence is real: several
  single-parameter neighbours swing net by >1 SOL because
  cash/slot sequencing changes which coins get entered.

## Parent verifier fix (2026-12-15)

Independent Verifier (static PASS, conditional on parent sim;
parent reproduced +2.887863 exactly) flagged: breadth could
re-buy an already-counted mint, and a same-batch breadth+main
double-buy could jointly exceed the per-reply cap. Fix: breadth
skips counted mints and registers its mint as pending. A faster
breadth pace (elapsed/1800) was tried and rejected: dev fell to
+1.964 (breadth slots blocked main entries). Shipped fix grades
**+2.929660 SOL**, DD 23.48%, 759 fills, 98 coins/mints,
98 round trips, interval −3.15..+10.57, net@2x fees +0.902,
action log cdeed225… (grade-local --driver process, parent).
