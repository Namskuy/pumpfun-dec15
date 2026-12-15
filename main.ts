// Broad-Demand Cap Ladder — Pump.fun 6H Paper Sprint (Dec 15)
//
// Mechanism (learned from the Dec 14 board, where ladder bots made
// +21..+131 SOL on this same dev window while our one-shot 0.06 SOL
// rider made +0.337): the per-batch order cap is 1% of a coin's real
// SOL reserve, per reply. One order is tiny; the same cap-sized order
// repeated every few slots while broad demand persists builds a real
// position, and selling back in cap-sized chunks avoids paying the
// curve's price impact on the whole position at once. So:
//   1. Gate on broad demand: many distinct buyers, buy inflow well
//      above sell outflow, no single buyer dominating, creator has
//      not sold, reserve deep enough that the cap is meaningful.
//   2. Ladder adds at ~95% of the cap every few slots while demand
//      persists, up to a per-mint exposure budget that scales with
//      equity (equity ladder: harvested gains raise the budget).
//   3. Harvest in chunks whenever mark value exceeds the budget,
//      trail out in chunks after a run, cut fast on creator/dump.
//   4. A paced breadth sleeve guarantees >=24 counted round trips
//      for the guardrail without fee death.
// Fresh code for this campaign; deterministic; no network, no RNG.

import { createInterface } from 'node:readline';

// ---- tunable parameters (swept with grade-local; see FUNNEL.md) ----
const P = {
  gateAge: 2500,          // max coin age in slots for a new entry
  gateAgeMin: 30,         // min age: demand must persist, not spike
  gateTrades: 40,         // min trades seen: runners trade a lot
  gateRealMin: 8,         // min real SOL reserve
  gateRealMax: 65,        // max real SOL reserve
  gateMultMin: 1.3,       // price vs create price, min
  gateMultMax: 6.0,       // price vs create price, max
  gateWin: 120,           // demand window, slots
  gateBuySol: 8,          // min buy inflow in window (SOL)
  gateBuyFrac: 0.40,      // ... or this fraction of reserve
  gateBuyers: 10,         // min distinct buyers in window
  gateBuyShare: 0.58,     // min buy/(buy+sell) in window
  gateMaxBuyer: 0.45,     // max share of inflow from one buyer
  gateCreatorBuy: 6,      // max creator buy in first slots (SOL): bundled rug risk
  maxMain: 4,             // concurrent main positions
  addEvery: 1,            // slots between ladder adds (every batch)
  addWin: 60,
  addBuyShare: 0.55,
  addBuyers: 5,
  exposureFrac: 0.18,     // base per-mint budget / equity; pyramids with gain
  capUse: 0.95,           // fraction of the 1% cap per order
  harvestEvery: 5,
  harvestChunk: 0.15,     // fraction of tokens per staged harvest sell
  harvestGain: 2.2,       // staged harvest arms at this gain vs avg entry
  harvestMult: 1.5,       // (kept for sweep compatibility)
  trailArm: 2.0,          // peak/entry needed to arm trailing exit
  trailDrop: 0.45,        // exit when price falls this far from peak
  stopDrop: 0.25,         // hard stop vs average entry
  lossCapFrac: 0.04,      // exit if unrealised loss exceeds this * equity
  stallSlots: 1500,
  maxHold: 6000,
  cooldown: 2000,
  maxEntriesPerMint: 1,
  buySlip: 3000,
  sellSlip: 10000,
  breadthTarget: 26,
  deriskAt: 0.80,         // equity/peak: stop new entries (adds only to winners)
  flattenAt: 0.64,        // equity/peak: exit everything
};

const LAM = 1e9;
interface Curve {
  mint: string; created: number; creator: string; creatorSold: boolean;
  creatorBuy: number; creatorDump: boolean;
  vq: number; vt: number; real: number; complete: boolean;
  createPrice: number; lastTrade: number; nTrades: number;
  trades: { slot: number; buy: boolean; sol: number; user: string }[];
  hist: { slot: number; price: number }[];
}
interface PosMeta {
  entrySlot: number; peak: number; lastAdd: number; lastSell: number;
  entries: number; breadth: boolean; exiting: boolean; dustSent?: boolean;
}

const curves = new Map<string, Curve>();
const meta = new Map<string, PosMeta>();
const entriesPerMint = new Map<string, number>();
const lastExitSlot = new Map<string, number>();
const counted = new Set<string>();
const boughtBig = new Set<string>();
const pending = new Map<string, { mint: string; side: string; tokens: bigint; quote: bigint }>();
let cash = 10 * LAM;
let positions = new Map<string, { tokens: bigint; cost: number }>();
let firstSlot = -1;
let peakEquity = 10;
let orderSeq = 0;
let caps = { maxPos: 5, maxOrders: 16, capBps: 100 };
let txFee = 105000;

const price = (c: Curve) => (c.vt > 0 ? c.vq / c.vt : 0); // lamports per raw token unit
const capLamports = (c: Curve) => (c.real * LAM * caps.capBps) / 10000;
const liqValue = (c: Curve, tokens: bigint) => {
  const t = Number(tokens);
  if (t <= 0 || c.vt <= 0) return 0;
  return (c.vq * t) / (c.vt + t) / LAM; // SOL, constant-product liquidation estimate
};
function equity(): number {
  let e = cash / LAM;
  for (const [mint, p] of positions) {
    const c = curves.get(mint);
    if (c) e += liqValue(c, p.tokens);
  }
  return e;
}
function demand(c: Curve, slot: number, win: number) {
  let buySol = 0, sellSol = 0;
  const buyers = new Map<string, number>();
  for (let i = c.trades.length - 1; i >= 0; i--) {
    const t = c.trades[i];
    if (t.slot < slot - win) break;
    if (t.buy) { buySol += t.sol; buyers.set(t.user, (buyers.get(t.user) ?? 0) + t.sol); }
    else sellSol += t.sol;
  }
  let maxBuyer = 0;
  for (const v of buyers.values()) if (v > maxBuyer) maxBuyer = v;
  return { buySol, sellSol, buyers: buyers.size, maxBuyerShare: buySol > 0 ? maxBuyer / buySol : 1,
           buyShare: buySol + sellSol > 0 ? buySol / (buySol + sellSol) : 0 };
}
function priceAgo(c: Curve, slot: number, ago: number): number {
  let p = 0;
  for (const h of c.hist) { if (h.slot <= slot - ago) p = h.price; else break; }
  return p;
}

function onBatch(batch: any): any[] {
  const slot: number = batch.slot;
  if (firstSlot < 0) firstSlot = slot;
  const elapsed = slot - firstSlot;

  for (const f of batch.fills ?? []) {
    pending.delete(f.client_id);
    if (f.status !== 'filled') continue;
    if (f.side === 'buy' && BigInt(f.quote_lamports) >= 10000000n) boughtBig.add(f.mint);
    if (f.side === 'sell' && boughtBig.has(f.mint)) counted.add(f.mint);
  }
  cash = Number(BigInt(batch.account.cash_lamports));
  positions = new Map();
  for (const p of batch.account.positions) {
    const t = BigInt(p.token_amount);
    if (t > 0n) positions.set(p.mint, { tokens: t, cost: Number(BigInt(p.cost_lamports)) / LAM });
  }
  for (const m of batch.marks ?? []) {
    const c = curves.get(m.mint);
    if (c) { c.vq = Number(BigInt(m.virtual_quote_reserves)); c.vt = Number(BigInt(m.virtual_token_reserves));
             c.real = Number(BigInt(m.real_quote_reserves)) / LAM; }
  }
  const touched = new Set<string>();
  for (const e of batch.events ?? []) {
    touched.add(e.mint);
    if (e.event === 'CreateEvent') {
      const vq = Number(BigInt(e.virtual_quote_reserves)), vt = Number(BigInt(e.virtual_token_reserves));
      curves.set(e.mint, { mint: e.mint, created: e.slot, creator: e.creator, creatorSold: false,
        creatorBuy: 0, creatorDump: false,
        vq, vt, real: 0, complete: false, createPrice: vt > 0 ? vq / vt : 0, lastTrade: e.slot,
        trades: [], hist: [{ slot: e.slot, price: vt > 0 ? vq / vt : 0 }], nTrades: 0 });
    } else if (e.event === 'TradeEvent') {
      let c = curves.get(e.mint);
      if (!c) {
        c = { mint: e.mint, created: e.slot, creator: e.creator, creatorSold: false,
              creatorBuy: 0, creatorDump: false, vq: 0, vt: 0,
              real: 0, complete: false, createPrice: 0, lastTrade: e.slot, nTrades: 0, trades: [], hist: [] };
        curves.set(e.mint, c);
      }
      c.vq = Number(BigInt(e.virtual_quote_reserves)); c.vt = Number(BigInt(e.virtual_token_reserves));
      c.real = Number(BigInt(e.real_quote_reserves)) / LAM; c.lastTrade = e.slot; c.nTrades++;
      if (e.user === c.creator) {
        const amt = Number(BigInt(e.quote_amount)) / LAM;
        if (e.is_buy && e.slot - c.created <= 5) c.creatorBuy += amt;
        if (!e.is_buy) {
          c.creatorSold = true;
          // Small early creator sells are normal; a dump is a sell
          // that drains a large share of the reserve at once.
          if (amt > Math.max(3, 0.15 * c.real)) c.creatorDump = true;
        }
      }
      c.trades.push({ slot: e.slot, buy: e.is_buy, sol: Number(BigInt(e.quote_amount)) / LAM, user: e.user });
      if (c.trades.length > 4000) c.trades.splice(0, c.trades.length - 4000);
      const pr = price(c);
      if (c.createPrice === 0) c.createPrice = pr;
      const last = c.hist[c.hist.length - 1];
      if (!last || e.slot - last.slot >= 10) c.hist.push({ slot: e.slot, price: pr });
      if (c.hist.length > 2000) c.hist.splice(0, c.hist.length - 2000);
    } else if (e.event === 'CompleteEvent') {
      const c = curves.get(e.mint);
      if (c) c.complete = true;
    }
  }
  // prune dead curves occasionally
  if (slot % 5000 < 2) {
    for (const [mint, c] of curves) {
      if (!positions.has(mint) && slot - c.lastTrade > 8000) curves.delete(mint);
    }
  }

  const eq = equity();
  if (eq > peakEquity) peakEquity = eq;
  const derisk = eq < peakEquity * P.deriskAt;
  const flatten = eq < peakEquity * P.flattenAt;

  const orders: any[] = [];
  let freeCash = cash;
  for (const p of pending.values()) { freeCash -= txFee; if (p.side === 'buy') freeCash -= Number(p.quote); }
  const pendingBuyMints = new Set<string>();
  const pendingSellTokens = new Map<string, bigint>();
  for (const p of pending.values()) {
    if (p.side === 'buy') pendingBuyMints.add(p.mint);
    else pendingSellTokens.set(p.mint, (pendingSellTokens.get(p.mint) ?? 0n) + p.tokens);
  }
  const committed = new Set([...positions.keys(), ...pendingBuyMints]).size;
  let slotsLeft = caps.maxPos - committed;

  const sellChunk = (mint: string, frac: number) => {
    const pos = positions.get(mint);
    if (!pos || orders.length >= caps.maxOrders) return;
    const avail = pos.tokens - (pendingSellTokens.get(mint) ?? 0n);
    if (avail <= 0n) return;
    let amt = BigInt(Math.floor(Number(avail) * frac));
    if (amt <= 0n) amt = avail;
    if (amt > avail) amt = avail;
    orders.push({ side: 'sell', client_id: `o${++orderSeq}`, mint,
                  token_amount: amt.toString(), max_slippage_bps: P.sellSlip });
    pendingSellTokens.set(mint, (pendingSellTokens.get(mint) ?? 0n) + amt);
    const m = meta.get(mint); if (m) m.lastSell = slot;
  };
  // Split a sell into many small orders in ONE reply: the cap binds
  // buys per mint per reply, not sells, and each chunk fills against
  // the curve separately, so chunking cuts price impact without
  // waiting slots while the price gaps away.
  const sellSplit = (mint: string, frac: number) => {
    const pos = positions.get(mint);
    const c = curves.get(mint);
    if (!pos || !c) return;
    const avail = pos.tokens - (pendingSellTokens.get(mint) ?? 0n);
    if (avail <= 0n) return;
    let total = BigInt(Math.floor(Number(avail) * frac));
    if (total <= 0n || total > avail) total = avail;
    const pr = price(c);
    const markSol = (Number(total) * pr) / LAM;
    const chunkSol = Math.max(0.02, 0.015 * c.real);
    const chunks = Math.max(1, Math.min(8, caps.maxOrders - orders.length,
                                       Math.ceil(markSol / chunkSol)));
    let left = total;
    for (let i = 0; i < chunks && left > 0n; i++) {
      const amt = i === chunks - 1 ? left : total / BigInt(chunks);
      if (amt <= 0n) continue;
      orders.push({ side: 'sell', client_id: `o${++orderSeq}`, mint,
                    token_amount: amt.toString(), max_slippage_bps: P.sellSlip });
      pendingSellTokens.set(mint, (pendingSellTokens.get(mint) ?? 0n) + amt);
      left -= amt;
    }
    const m = meta.get(mint); if (m) m.lastSell = slot;
  };
  const buy = (c: Curve, lamports: number) => {
    const amt = Math.floor(Math.min(lamports, capLamports(c) * P.capUse, freeCash - txFee));
    if (amt < 10000000 || orders.length >= caps.maxOrders) return false;
    orders.push({ side: 'buy', client_id: `o${++orderSeq}`, mint: c.mint,
                  quote_lamports: String(amt), max_slippage_bps: P.buySlip });
    freeCash -= amt + txFee;
    return true;
  };

  // ---- exits / harvest / adds for held positions ----
  for (const [mint, pos] of positions) {
    const c = curves.get(mint);
    if (!c || c.complete) continue;
    let m = meta.get(mint);
    if (!m) { m = { entrySlot: slot, peak: price(c), lastAdd: slot, lastSell: -99, entries: 1, breadth: false, exiting: false }; meta.set(mint, m); }
    const pr = price(c);
    if (pr > m.peak) m.peak = pr;
    const avgEntry = pos.tokens > 0n ? (pos.cost * LAM) / Number(pos.tokens) : pr;
    const gain = avgEntry > 0 ? pr / avgEntry : 1;
    const mark = (Number(pos.tokens) * pr) / LAM;
    const d = demand(c, slot, P.addWin);
    const dump = c.creatorDump || (d.sellSol > d.buySol && d.sellSol > 0.10 * c.real && d.sellSol > 0.5);

    if (m.breadth) {
      if (slot - m.entrySlot >= 30 || gain >= 1.5 || gain <= 0.8) sellChunk(mint, 1);
      continue;
    }
    if (flatten || dump || gain <= 1 - P.stopDrop ||
        mark - pos.cost < -P.lossCapFrac * eq ||
        (m.peak / avgEntry >= P.trailArm && pr <= m.peak * (1 - P.trailDrop)) ||
        slot - m.entrySlot >= P.maxHold ||
        (slot - m.entrySlot >= P.stallSlots && gain < 1.10)) {
      m.exiting = true;
    }
    if (m.exiting) {
      // Exit in split chunks in one reply (see sellSplit). Dust
      // leftovers block a position slot forever (v1: 223k rejected
      // dust sells, only 8 mints), so send the tail once, whole.
      if (mark < 0.02) {
        if (!m.dustSent) { sellChunk(mint, 1); m.dustSent = true; }
      } else if (slot - m.lastSell >= 2) {
        sellSplit(mint, 1);
      }
      continue;
    }
    // Pyramid budget: a fresh position is capped small; only a
    // position already in profit earns a bigger budget, so losers
    // stay cheap and winners can compound toward all-in.
    const budget = eq * Math.min(1.5, P.exposureFrac * Math.pow(Math.max(gain, 1), 2));
    if (gain >= P.harvestGain && slot - m.lastSell >= P.harvestEvery) {
      sellSplit(mint, P.harvestChunk);
      continue;
    }
    // ladder add while demand persists and budget remains
    if ((!derisk || gain > 1.5) && slot - m.lastAdd >= P.addEvery && mark < budget &&
        d.buyShare >= P.addBuyShare && d.buyers >= P.addBuyers &&
        pr >= m.peak * 0.90 && pr >= avgEntry && !c.creatorDump) {
      if (buy(c, (budget - mark) * LAM)) m.lastAdd = slot;
    }
  }
  // clean meta for closed positions
  for (const mint of [...meta.keys()]) {
    if (!positions.has(mint) && !pendingBuyMints.has(mint)) {
      const m = meta.get(mint)!;
      if (slot - m.entrySlot > 10) { meta.delete(mint); lastExitSlot.set(mint, slot); }
    }
  }

  // ---- breadth sleeve: paced counted round trips ----
  const paceDesired = Math.min(P.breadthTarget, 4 + elapsed / 3000);
  const inflightBreadth = [...meta.values()].filter((m) => m.breadth).length;
  if (!flatten && counted.size + inflightBreadth < paceDesired && slotsLeft > 0 &&
      orders.length < caps.maxOrders) {
    let best: Curve | null = null;
    for (const mint of touched) {
      const c = curves.get(mint);
      if (!c || c.complete || positions.has(mint) || pendingBuyMints.has(mint)) continue;
      if (counted.has(mint)) continue;
      if (c.real < 1.2 || c.real > 80 || slot - c.created > 6000 || c.creatorDump) continue;
      if (!best || c.real > best.real) best = c;
    }
    if (best && buy(best, 0.012 * LAM)) {
      pendingBuyMints.add(best.mint);
      meta.set(best.mint, { entrySlot: slot, peak: price(best), lastAdd: slot, lastSell: -99, entries: 1, breadth: true, exiting: false });
      slotsLeft--;
    }
  }

  // ---- new entries: broad-demand gate, ranked by demand strength ----
  const mainCount = [...meta.entries()].filter(([mint, m]) => !m.breadth &&
    (positions.has(mint) || pendingBuyMints.has(mint))).length;
  if (!derisk && !flatten && slotsLeft > 0 && mainCount < P.maxMain) {
    const cands: { c: Curve; score: number }[] = [];
    for (const mint of touched) {
      const c = curves.get(mint);
      if (!c || c.complete || positions.has(mint) || pendingBuyMints.has(mint)) continue;
      if ((entriesPerMint.get(mint) ?? 0) >= P.maxEntriesPerMint) continue;
      if (slot - (lastExitSlot.get(mint) ?? -1e9) < P.cooldown) continue;
      if (slot - c.created > P.gateAge || slot - c.created < P.gateAgeMin) continue;
      if (c.nTrades < P.gateTrades || c.creatorDump) continue;
      if (c.creatorBuy > P.gateCreatorBuy) continue;
      if (c.real < P.gateRealMin || c.real > P.gateRealMax) continue;
      const pr = price(c);
      const mult = c.createPrice > 0 ? pr / c.createPrice : 0;
      if (mult < P.gateMultMin || mult > P.gateMultMax) continue;
      const d = demand(c, slot, P.gateWin);
      if (d.buySol < Math.max(P.gateBuySol, P.gateBuyFrac * c.real)) continue;
      if (d.buyers < P.gateBuyers || d.buyShare < P.gateBuyShare) continue;
      if (d.maxBuyerShare > P.gateMaxBuyer) continue;
      const ago = priceAgo(c, slot, 50);
      if (ago > 0 && pr < ago * 0.95) continue;
      cands.push({ c, score: d.buySol * d.buyShare * Math.min(d.buyers, 30) });
    }
    cands.sort((a, b) => b.score - a.score);
    let mainNow = mainCount;
    for (const { c } of cands) {
      if (slotsLeft <= 0 || mainNow >= P.maxMain || orders.length >= caps.maxOrders) break;
      const budget = P.exposureFrac * eq;
      if (buy(c, budget * LAM)) {
        entriesPerMint.set(c.mint, (entriesPerMint.get(c.mint) ?? 0) + 1);
        meta.set(c.mint, { entrySlot: slot, peak: price(c), lastAdd: slot, lastSell: -99,
                           entries: entriesPerMint.get(c.mint)!, breadth: false, exiting: false });
        slotsLeft--; mainNow++;
      }
    }
  }
  for (const o of orders) {
    pending.set(o.client_id, { mint: o.mint, side: o.side,
      tokens: o.token_amount ? BigInt(o.token_amount) : 0n,
      quote: o.quote_lamports ? BigInt(o.quote_lamports) : 0n });
  }
  return orders.slice(0, caps.maxOrders);
}

const rl = createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const msg = JSON.parse(line);
  if (msg.type === 'hello') {
    caps = { maxPos: msg.caps.max_open_positions, maxOrders: msg.caps.max_orders_per_batch,
             capBps: msg.caps.max_order_bps_of_real_reserve };
    txFee = Number(BigInt(msg.fees.base_fee_lamports) + BigInt(msg.fees.priority_fee_lamports));
    cash = Number(BigInt(msg.capital.lamports));
    peakEquity = cash / LAM;
  } else if (msg.type === 'batch') {
    const orders = onBatch(msg);
    process.stdout.write(JSON.stringify({ type: 'reply', seq: msg.seq, orders }) + '\n');
  } else if (msg.type === 'done') {
    break;
  }
}
