import { db } from '../db';
import { commodityName, sameCommodity } from './commodities';
import { setStock, stockChanges } from './deleteRun';
import { ONGOING_AT } from './missions';
import { telemetryStatus } from './telemetryMonitor';
import { saveCargoSale, savePurchase, updateEntryStatus } from './trading';

// Cargo bought and sold at a commodity terminal, read from Game.log. The game logs what the player
// asks the terminal for. If the terminal refuses, an error follows within half a second. If it
// accepts, nothing follows, so a trade counts once no error came for a while.
//
// A trade is recorded on a run as an ordinary purchase or sale. That happens by itself only when it
// is clear which run it belongs to, and that the player didn't type it in already.

export type Side = 'buy' | 'sell';

export interface TradeRequest {
  side: Side;
  guid: string;
  shop: string;
  /** What was paid or received in all. */
  total: number;
  /** Null when the log doesn't say. */
  scu: number | null;
  boxes: number | null;
  scuPerBox: number | null;
}

const PATTERN_REQUEST = /::SendCommodity(Buy|Sell)Request>/;
const PATTERN_REFUSED = /::RmToken_CommodityTransactionResponse>.*\bresult\[(?!Success\])/;
const PATTERN_LOCATION = /<RequestLocationInventory>.*\bLocation\[([^\]]+)\]/;
const PATTERN_TRAVELLED = /Quantum Drive Arrived|<Join PU>/;

/** Wait this long for an error before a trade counts. */
const SETTLE_MS = 5_000;
/** An error can come later than that when the server is slow. It then takes the trade back. */
export const REFUSED_WITHIN_S = 30;
/** Only a trade read this soon happened where the player is now. */
const JUST_NOW_MS = 15_000;

const field = (line: string, name: string): string | null => new RegExp(`\\b${name}\\[([^\\]]*)\\]`).exec(line)?.[1] ?? null;

/** A purchase or sale that the player asked a commodity terminal for, or null for any other line. */
export function parseTradeRequest(line: string): TradeRequest | null {
  const m = PATTERN_REQUEST.exec(line);
  if (!m) return null;
  const side: Side = m[1] === 'Buy' ? 'buy' : 'sell';
  const guid = field(line, 'resourceGUID');
  const total = parseFloat(field(line, side === 'buy' ? 'price' : 'amount') ?? '');
  // Purchases are in hundredths, "12000.000000 cSCU", and sales in whole SCU, "120".
  const [, amount, unit] = /^([\d.]+)\s*(\w*)$/.exec(field(line, 'quantity') ?? '') ?? [];
  if (!guid || !(total > 0)) return null;

  const scuPerBox = parseFloat(field(line, 'boxSize') ?? '');
  const boxes = parseFloat(field(line, 'unitAmount') ?? '');
  const inBoxes = scuPerBox > 0 && boxes > 0 ? scuPerBox * boxes : null;
  // Loose items are sold by the piece, so that number isn't SCU.
  let scu = field(line, 'transactionMode') === 'Entities' ? inBoxes : Number(amount) / (unit === 'cSCU' ? 100 : 1);
  if (!(scu! > 0)) scu = null;
  // The log has only one box size, also when there were more.
  const fits = scu != null && inBoxes != null && Math.abs(inBoxes - scu) < 0.005;
  return { side, guid, shop: field(line, 'shopName') ?? '', total, scu, boxes: fits ? boxes : null, scuPerBox: fits ? scuPerBox : null };
}

/** The side that a terminal refused, null for any other line, or 'unknown' when it doesn't say. */
export function parseRefusal(line: string): Side | 'unknown' | null {
  if (!PATTERN_REFUSED.test(line)) return null;
  const type = field(line, 'type');
  return type === 'Buying' ? 'buy' : type === 'Selling' ? 'sell' : 'unknown';
}

/** Where the player is, null once they travelled on, or undefined for a line that doesn't say. */
export function parsePlace(line: string): string | null | undefined {
  const m = PATTERN_LOCATION.exec(line);
  if (m) return placeName(m[1]);
  return PATTERN_TRAVELLED.test(line) ? null : undefined;
}

const STATIONS: Record<string, string> = {
  RR_ARC_LEO: 'Baijini Point', RR_CRU_LEO: 'Seraphim Station', RR_HUR_LEO: 'Everus Harbor', RR_MIC_LEO: 'Port Tressler',
  AsteroidClusterBase_Nyx_Social_Keeger_002: "People's Service Station Delta", // the other numbers aren't known
};

/** Turns the game's code for a place into its name: "Stanton4_NewBabbage" into "New Babbage". Null if it isn't clear. */
export function placeName(code: string): string | null {
  if (STATIONS[code]) return STATIONS[code];
  const lagrange = /^RR_([A-Z]{3})_(L\d)$/.exec(code);
  if (lagrange) return `${lagrange[1]}-${lagrange[2]}`;
  const gateway = /^RR_JP_([A-Z][a-z]+)([A-Z][a-z]+)$/.exec(code); // in the first system, to the second
  if (gateway) return `${gateway[2]} Gateway (${gateway[1]})`;
  const outpost = /_HDMS-?([A-Z][a-z]+)$/.exec(code);
  if (outpost) return `HDMS-${outpost[1]}`;
  const city = /^[A-Z][a-z]+\d*[a-z]?_([A-Z][A-Za-z0-9]+)$/.exec(code);
  return city ? city[1].replace(/([a-z0-9])([A-Z])/g, '$1 $2') : null;
}

// ─── Saving what the log says ────────────────────────────────────────────────

// One at a time, so that a log being imported and the one being watched can't both record a trade.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

/** Saves a trade and returns its id. Reading the same line again gives the same id. */
export async function saveTradeRequest(gameId: number, ts: number, request: TradeRequest, place: string | null): Promise<number> {
  const at = new Date(ts * 1000).toISOString();
  const isNow = Math.abs(Date.now() - ts * 1000) < JUST_NOW_MS;
  await db.run(
    `INSERT OR IGNORE INTO log_trades (game_id, occurred_at, side, commodity_guid, shop, total, scu, box_quantity, scu_per_box, location)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [gameId, at, request.side, request.guid, request.shop, request.total, request.scu, request.boxes, request.scuPerBox,
     (isNow ? telemetryStatus().location : null) ?? place],
  );
  return (await db.get(
    'SELECT id FROM log_trades WHERE game_id = ? AND occurred_at = ? AND side = ? AND commodity_guid = ?',
    [gameId, at, request.side, request.guid])).id;
}

/** Adds the place to trades that were saved before the log named it. */
export const fillInPlace = (ids: number[], place: string): Promise<void> => inTurn(async () => {
  await db.batch(ids.flatMap(id => [
    { sql: 'UPDATE log_trades SET location = ? WHERE id = ? AND location IS NULL', args: [place, id] },
    { sql: 'UPDATE trading_entries SET buy_location = ? WHERE log_trade_id = ? AND buy_location IS NULL', args: [place, id] },
    { sql: 'UPDATE sales SET location = ? WHERE log_trade_id = ? AND location IS NULL', args: [place, id] },
  ]));
});

/** Forgets a trade that the terminal refused, also if it was recorded already. */
export const refuseTrade = (id: number): Promise<void> => inTurn(async () => {
  await takeOut(id);
  await db.run('DELETE FROM log_trades WHERE id = ?', [id]);
});

// ─── Recording trades on runs ────────────────────────────────────────────────

/** SQL for the run that a trade `t` is recorded on, or null. */
const RUN_OF = `COALESCE(
  (SELECT run_id FROM trading_entries WHERE log_trade_id = t.id LIMIT 1),
  (SELECT run_id FROM sales WHERE log_trade_id = t.id LIMIT 1))`;

/** Whether the player typed in a trade on this run that can be the same one. */
async function maybeByHand(trade: any, runId: number): Promise<boolean> {
  const rows = await db.all(
    trade.side === 'buy'
      ? `SELECT commodity, total_cost AS total FROM trading_entries WHERE run_id = ?1 AND log_trade_id IS NULL
         UNION ALL SELECT COALESCE(item_name, ''), amount FROM expenses WHERE run_id = ?1`
      : 'SELECT commodity, total_revenue AS total FROM sales WHERE run_id = ? AND log_trade_id IS NULL', [runId]);
  return rows.some(r => Math.abs(r.total - trade.total) < 1 || (trade.commodity && sameCommodity(r.commodity, trade.commodity)));
}

async function record(trade: any, runId: number): Promise<void> {
  if (trade.side === 'buy') {
    await savePurchase({
      runId, commodity: trade.commodity, quantity: trade.scu, boxes: trade.box_quantity, scuPerBox: trade.scu_per_box,
      total: trade.total, buyLocation: trade.location, sellLocation: null, logTradeId: trade.id,
    });
  } else {
    await saveCargoSale({
      runId, commodity: trade.commodity, quantity: trade.scu, total: trade.total, location: trade.location,
      soldAt: trade.occurred_at, logTradeId: trade.id,
    }, sameCommodity);
  }
}

/** Undoes `record`: the run and the inventory become what they would be without this trade. */
async function takeOut(id: number): Promise<void> {
  const sold = await db.all('SELECT DISTINCT trading_entry_id AS id FROM sales WHERE log_trade_id = ? AND trading_entry_id IS NOT NULL', [id]);
  const stock = await stockChanges('log_trade_id', id);
  await db.batch([
    ...stock.flatMap(setStock),
    { sql: 'DELETE FROM inventory_transactions WHERE log_trade_id = ?', args: [id] },
    // Sales of this cargo stay on the run. Typed ones keep the id, so that the Trading tab lists them as sales of deleted cargo.
    { sql: 'UPDATE sales SET trading_entry_id = NULL WHERE log_trade_id IS NOT NULL AND trading_entry_id IN (SELECT id FROM trading_entries WHERE log_trade_id = ?)', args: [id] },
    { sql: 'DELETE FROM trading_entries WHERE log_trade_id = ?', args: [id] },
    { sql: 'DELETE FROM sales WHERE log_trade_id = ?', args: [id] },
  ]);
  for (const entry of sold) await updateEntryStatus(entry.id);
}

/** SQL for whether balance change `bc` is the money of trade `t`. */
const SAME_MONEY = `bc.amount = CAST(ROUND(CASE t.side WHEN 'buy' THEN -t.total ELSE t.total END) AS INTEGER)
  AND (julianday(bc.occurred_at) - julianday(t.occurred_at)) * 86400 BETWEEN -5 AND 60`;

/** SQL that is true for a balance change `bc` whose trade is still being checked, so it needs no question yet. */
export const TRADE_IN_PROGRESS = `EXISTS (
  SELECT 1 FROM log_trades t WHERE t.settled = 0 AND ${SAME_MONEY}
    AND (julianday('now') - julianday(t.occurred_at)) * 86400 < 60)`;

/** The app must not ask about money whose trade is recorded: it would then count twice. */
const claimBalanceChanges = () => db.run(
  `UPDATE balance_changes SET status = 'logged' WHERE status = 'pending' AND id IN (
     SELECT bc.id FROM balance_changes bc JOIN log_trades t ON ${SAME_MONEY}
     WHERE bc.status = 'pending' AND ${RUN_OF} IS NOT NULL)`);

/** Names new trades, and records the ones that clearly belong to a run. Returns how many were recorded. */
export const settleTrades = (gameId: number, now = Date.now()): Promise<number> => inTurn(async () => {
  let recorded = 0;
  const trades = await db.all(
    'SELECT * FROM log_trades WHERE game_id = ? AND settled = 0 AND occurred_at <= ? ORDER BY occurred_at, id',
    [gameId, new Date(now - SETTLE_MS).toISOString()]);
  for (const trade of trades) {
    trade.commodity ??= await commodityName(trade.commodity_guid);
    if (!trade.commodity) continue; // asked again later
    await db.run('UPDATE log_trades SET commodity = ?, settled = 1 WHERE id = ?', [trade.commodity, trade.id]);
    if (trade.hidden || trade.scu == null) continue;
    const runs = await db.all(`SELECT id, type FROM runs WHERE game_id = ? AND ${ONGOING_AT('?')} LIMIT 2`,
      [gameId, trade.occurred_at, trade.occurred_at]);
    // On a mining or salvage run, the same sale is often recorded on the Refining page.
    if (runs.length !== 1 || runs[0].type !== 'trading' || await maybeByHand(trade, runs[0].id)) continue;
    await record(trade, runs[0].id);
    recorded++;
  }
  await claimBalanceChanges();
  return recorded;
});

// ─── For the player ──────────────────────────────────────────────────────────

/** Why a trade can't be added, in words for the user. */
export class TradeError extends Error {}

/** Records a trade on the run the player chose. They fill in what the log doesn't say. */
export const addTrade = (id: number, runId: number, filledIn: { commodity?: string; scu?: number }): Promise<void> => inTurn(async () => {
  const trade = await db.get(`SELECT t.*, ${RUN_OF} AS run_id FROM log_trades t WHERE id = ?`, [id]);
  if (!trade) throw new TradeError('That trade no longer exists.');
  if (trade.run_id != null) throw new TradeError('That trade is already on a run.');
  if (!await db.get('SELECT id FROM runs WHERE id = ? AND game_id = ?', [runId, trade.game_id])) throw new TradeError('That run no longer exists.');
  trade.commodity ??= filledIn.commodity?.trim() || null;
  trade.scu ??= filledIn.scu! > 0 ? filledIn.scu : null;
  if (!trade.commodity) throw new TradeError('Enter which commodity it was.');
  if (trade.scu == null) throw new TradeError('Enter how many SCU it was.');
  await db.run('UPDATE log_trades SET commodity = ?, scu = ?, settled = 1 WHERE id = ?', [trade.commodity, trade.scu, id]);
  await record(trade, runId);
  if (trade.side === 'buy') {
    // Sales that are on the run already can be of this cargo, so they are recorded again.
    const sales = await db.all(
      `SELECT * FROM log_trades WHERE occurred_at > ? AND id IN (
         SELECT log_trade_id FROM sales WHERE run_id = ? AND trading_entry_id IS NULL) ORDER BY occurred_at, id`, [trade.occurred_at, runId]);
    for (const sale of sales.filter(s => sameCommodity(s.commodity, trade.commodity))) {
      await takeOut(sale.id);
      await record(sale, runId);
    }
  }
  await claimBalanceChanges();
});

/** Takes a trade off its run. It stays in the list, to add to another run or to hide. */
export const removeTrade = (id: number): Promise<void> => inTurn(() => takeOut(id));

/** Hides a trade that isn't on a run. The row stays, so that reading the log again doesn't bring it back. */
export const hideTrade = (id: number) => db.run('UPDATE log_trades SET hidden = 1 WHERE id = ?', [id]);

const VISIBLE = `SELECT * FROM (SELECT t.*, ${RUN_OF} AS run_id FROM log_trades t)`;

/** Trades that aren't on a run, newest first. */
export const looseTrades = (gameId: number) => db.all(
  `${VISIBLE} WHERE game_id = ? AND run_id IS NULL AND hidden = 0 ORDER BY occurred_at DESC, id DESC`, [gameId]);

/** The trades on a run, and the ones from during it that aren't on any. */
export async function runTrades(runId: number): Promise<{ added: any[]; during: any[] }> {
  const added = await db.all(`${VISIBLE} WHERE run_id = ? ORDER BY occurred_at, id`, [runId]);
  const during = await db.all(
    `${VISIBLE} v WHERE run_id IS NULL AND hidden = 0
       AND EXISTS (SELECT 1 FROM runs WHERE id = ? AND game_id = v.game_id AND ${ONGOING_AT('v.occurred_at')})
     ORDER BY occurred_at, id`, [runId]);
  for (const trade of during) trade.maybe_by_hand = await maybeByHand(trade, runId);
  return { added, during };
}
