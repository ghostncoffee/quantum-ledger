import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const GOLD = '21825507-7923-4683-9bf3-9cfe316940e3';
const WASTE = 'b999ef65-35be-45bf-908a-5eac6e06ba12';
const NEW_ONE = '00000000-1111-2222-3333-444444444444';
const day = '2026-10-04';

// The layout of these lines is from public logs of October and November 2026. Purchases, sales and
// places are the same in a log of 5.0. No refusal has been seen in 5.0 yet.
const line = (time: string, text: string, level = 'Notice') => `<${day}T${time}Z> [${level}] <CEntityComponentCommodityUIProvider::${text}`;
const buy = (time: string, guid: string, scu: number, total: number, box = 8, shop = 'SCShop_Levski_CargoOffice_Commodities') => line(time,
  `SendCommodityBuyRequest> Sending SShopCommodityBuyRequest - playerId[204713014658] shopId[833998721419] shopName[${shop}] kioskId[833998721416] price[${total}.000000] shopPricePerCentiSCU[86.400002] resourceGUID[${guid}] autoLoading[1] quantity[${scu * 100}.000000 cSCU] Cargo Box Data: boxSize[${box}.000000] | unitAmount[${Math.ceil(scu / box)}] [Team_CoreGameplayFeatures][Shops][UI]`);
const sell = (time: string, guid: string, scu: number, total: number, mode = 'ResourceContainer') => line(time,
  `SendCommoditySellRequest> Sending SShopCommoditySellRequest - playerId[204713014658] shopId[832828594576] shopName[SCShop_Admin_lt_base_g] kioskId[832828594575] amount[${total}.000000] resourceGUID[${guid}] autoLoading[1] quantity[${scu}] transactionMode[${mode}] Cargo Box Data:  ${mode === 'Entities' ? '' : `[boxSize[8] | unitAmount[${scu / 8}]] `}[Team_CoreGameplayFeatures][Shops][UI]`);
const refused = (time: string, type: string) => line(time,
  `RmToken_CommodityTransactionResponse> Commodity Transaction Response Error - playerId[204713014658] result[CargoCreationFailed] type[${type}] [Team_CoreGameplayFeatures][Shops]`, 'Error');
const place = (time: string, code: string) =>
  `<${day}T${time}Z> [Notice] <RequestLocationInventory> Player[Pilot] requested inventory for Location[${code}] [Team_CoreGameplayFeatures][Inventory]`;

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  const { sameCommodity } = await import('../lib/commodities');
  const { placeName, parseTradeRequest, settleTrades } = await import('../lib/logTrades');
  await initDb();
  const app = express().use(express.json());
  for (const [url, file] of [['log-trades', 'logTrades'], ...['expenses', 'inventory', 'missions', 'runs', 'sales', 'telemetry', 'trading'].map(n => [n, n])]) {
    app.use(`/api/${url}`, (await import(`./${file}`)).default);
  }
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const realFetch = globalThis.fetch;
  let wiki: string | null = null; // the name it gives for NEW_ONE, or null for no internet
  let asked = 0;
  globalThis.fetch = (async (input: any, init?: any) => {
    if (String(input).startsWith(base)) return realFetch(input, init);
    asked++;
    assert.ok(String(input).endsWith(NEW_ONE), 'only asks about ids that did not come with the app');
    if (!wiki) throw new TypeError('fetch failed');
    return Response.json({ data: { name: wiki } });
  }) as typeof fetch;
  const call = (method: string, url: string, body?: object) =>
    fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await call(method, url, body);
    const data = await res.json();
    assert.ok(res.ok, `${method} ${url}: ${JSON.stringify(data)}`);
    return data;
  };
  const gameId = 1;
  const load = async (...lines: string[]) => (await send('POST', '/missions/import-log', {
    gameId, lines: [`<${day}T00:00:00.000Z> [Trace] Environment:   PUB`, ...lines],
  })).trades;
  const newRun = async (from: string, to: string, type = 'trading') => {
    const { id } = await send('POST', '/runs', { gameId, type, startedAt: `${day}T${from}:00:00.000Z` });
    await send('PUT', `/runs/${id}`, { status: 'completed', endedAt: `${day}T${to}:00:00.000Z` });
    return id as number;
  };
  const cargo = (runId: number) => send('GET', `/trading/run/${runId}`);
  const run = (runId: number) => send('GET', `/runs/${runId}`);
  const trades = (runId: number) => send('GET', `/log-trades/run/${runId}`);
  const loose = () => send('GET', `/log-trades?gameId=${gameId}`);
  const stock = async (item: string) => (await db.get('SELECT quantity FROM inventory WHERE item = ?', [item]))?.quantity ?? null;

  // ── What a line says ──
  assert.deepEqual(parseTradeRequest(buy('01:00:00.000', GOLD, 120, 1036801)),
    { side: 'buy', guid: GOLD, shop: 'SCShop_Levski_CargoOffice_Commodities', total: 1036801, scu: 120, boxes: 15, scuPerBox: 8 });
  assert.deepEqual(parseTradeRequest(sell('01:00:00.000', GOLD, 120, 1470960)),
    { side: 'sell', guid: GOLD, shop: 'SCShop_Admin_lt_base_g', total: 1470960, scu: 120, boxes: 15, scuPerBox: 8 });
  assert.equal(parseTradeRequest(buy('01:00:00.000', GOLD, 100, 5))!.boxes, null, 'more than one box size');
  assert.equal(parseTradeRequest(sell('01:00:00.000', GOLD, 1, 242550, 'Entities'))!.scu, null, 'a number of pieces');
  assert.equal(parseTradeRequest('<2026-10-11T02:26:16.889Z> [Notice] <CEntityComponentShopUIProvider::SendShopBuyRequest> Sending SShopBuyRequest - playerId[1] shopId[2] shopName[SCShop_XS] kioskId[3] client_price[19175.000000] itemName[grin_tractor_01] quantity[1]'), null);
  assert.deepEqual(['Nyx_Levski', 'Stanton4_NewBabbage', 'Stanton3_Area18', 'RR_MIC_LEO', 'RR_CRU_L5', 'RR_JP_NyxPyro', 'Stanton1a_HurdynMining_HDMSBezdek', 'AsteroidClusterBase_Nyx_Social_Keeger_004'].map(placeName),
    ['Levski', 'New Babbage', 'Area18', 'Port Tressler', 'CRU-L5', 'Pyro Gateway (Nyx)', 'HDMS-Bezdek', null]);

  // ── A trading run fills itself in ──
  const first = await newRun('01', '03');
  const log = [
    place('01:05:00.000', 'Nyx_Levski'),
    buy('01:10:00.000', GOLD, 64, 640000),
    buy('01:10:30.000', GOLD, 32, 330000),
    buy('01:11:00.000', WASTE, 8, 100),
    refused('01:11:00.400', 'Buying'), // only the last one
    `<${day}T01:20:00.000Z> [Notice] <Jump> Quantum Drive Arrived - Arrived at Final Destination`,
    sell('02:00:00.000', GOLD, 80, 1200000),
  ];
  assert.deepEqual(await load(...log), { found: 3, added: 3 });
  let entries = await cargo(first);
  assert.deepEqual(entries.map((e: any) => [e.commodity, e.quantity_bought, e.box_quantity, e.buy_price_per_unit, e.total_cost, e.buy_location, e.sold_quantity, e.revenue, e.status]), [
    ['Gold', 64, 8, 80000, 640000, 'Levski', 64, 960000, 'sold'],
    ['Gold', 32, 4, 82500, 330000, 'Levski', 16, 240000, 'partial'],
  ]);
  assert.equal((await run(first)).profit, 1200000 - 970000);
  assert.equal(await stock('Gold'), 16);
  assert.equal((await trades(first)).added.length, 3);
  assert.equal((await trades(first)).added[2].location, null, 'not the place they left');
  assert.equal(asked, 0);

  // Reading it again adds nothing.
  assert.deepEqual(await load(...log), { found: 0, added: 0 });
  assert.equal((await cargo(first)).length, 2);

  // ── Taking a trade off a run, and putting it back ──
  const [bought, , sold] = (await trades(first)).added;
  await send('DELETE', `/log-trades/${sold.id}/run`);
  assert.equal(await stock('Gold'), 96);
  assert.deepEqual((await cargo(first)).map((e: any) => e.status), ['in_transit', 'in_transit']);
  assert.equal((await run(first)).profit, -970000);
  assert.deepEqual((await trades(first)).during.map((t: any) => t.id), [sold.id]);
  await load(...log);
  assert.equal((await run(first)).profit, -970000, 'reading the log does not bring it back');
  const again = await Promise.all([1, 2].map(() => call('POST', `/log-trades/${sold.id}/run`, { runId: first })));
  assert.deepEqual(again.map(r => r.status).sort(), [200, 409], 'a double click adds it once');
  assert.equal((await run(first)).profit, 230000);
  assert.equal(await stock('Gold'), 16);

  // The bin on the Trading tab does the same, and the sale of that cargo stays.
  await send('DELETE', `/trading/${entries[0].id}`);
  assert.equal((await run(first)).profit, 1200000 - 330000);
  assert.deepEqual((await trades(first)).during.map((t: any) => t.id), [bought.id]);
  assert.equal(await stock('Gold'), 0);

  // Added again, the sale is of that cargo once more.
  await send('POST', `/log-trades/${bought.id}/run`, { runId: first });
  assert.equal((await run(first)).profit, 230000);
  assert.equal(await stock('Gold'), 16);
  assert.deepEqual((await cargo(first)).map((e: any) => [e.quantity_bought, e.sold_quantity]), [[32, 32], [64, 48]]);
  await send('DELETE', `/log-trades/${bought.id}/run`);
  await send('DELETE', `/log-trades/${bought.id}`);
  assert.deepEqual((await trades(first)).during, []);
  await load(...log);
  assert.deepEqual(await loose(), [], 'hidden for good');

  // Deleting a run keeps its trades, without a run.
  await send('DELETE', `/runs/${first}`);
  assert.equal(await stock('Gold'), 0);
  assert.equal((await loose()).length, 2);
  for (const t of await loose()) await send('DELETE', `/log-trades/${t.id}`);

  // ── When it isn't clear, the player chooses ──
  const mining = await newRun('04', '05', 'mining');
  const both = [await newRun('06', '07'), await newRun('06', '07')];
  assert.deepEqual(await load(
    sell('04:30:00.000', GOLD, 8, 100), sell('06:30:00.000', GOLD, 8, 200), sell('08:30:00.000', GOLD, 8, 300)), { found: 3, added: 0 });
  assert.deepEqual((await loose()).map((t: any) => t.total), [300, 200, 100]);
  assert.equal((await trades(mining)).during.length, 1);
  assert.equal((await trades(both[1])).during.length, 1);
  await send('POST', `/log-trades/${(await loose())[0].id}/run`, { runId: mining }); // from another time
  assert.equal((await run(mining)).revenue, 300, 'sold without having been bought on the run');

  // ── What was typed in already isn't added again ──
  const typed = await newRun('09', '10');
  await send('POST', '/trading', { runId: typed, commodity: 'gold', boxQuantity: 8, scuPerBox: 8, buyPricePerUnit: 80000 });
  await send('POST', '/expenses', { runId: typed, category: 'other', amount: 5000 });
  assert.deepEqual(await load(buy('09:10:00.000', GOLD, 64, 640000), buy('09:11:00.000', WASTE, 16, 5000), sell('09:50:00.000', GOLD, 64, 900000)), { found: 3, added: 1 });
  assert.deepEqual((await trades(typed)).during.map((t: any) => t.maybe_by_hand), [true, true]);
  assert.equal((await cargo(typed))[0].status, 'sold', 'the sale is taken from the cargo that was typed in');
  assert.equal((await run(typed)).profit, 900000 - 640000 - 5000);

  // ── Typed sales of cargo from the log, and the other way around ──
  const mixed = await newRun('19', '20');
  await load(buy('19:05:00.000', GOLD, 16, 1600));
  const typedSale = async (entryId: number) => (await send('POST', '/sales', { runId: mixed, tradingEntryId: entryId, commodity: 'Gold', quantitySold: 8, pricePerUnit: 125, totalRevenue: 1000 })).id;
  await typedSale((await cargo(mixed))[0].id);
  await load(sell('19:50:00.000', GOLD, 8, 1100));
  assert.equal((await trades(mixed)).added.length, 1, 'the sale may be the typed one');
  await send('POST', `/log-trades/${(await trades(mixed)).during[0].id}/run`, { runId: mixed });
  assert.equal((await run(mixed)).revenue, 2100);
  // Deleting the typed sale puts back its own stock, not that of the sale from the log.
  const goldBefore = await stock('Gold');
  const typedId = (await send('GET', `/sales/run/${mixed}`)).find((s: any) => s.log_trade_id == null).id;
  await send('DELETE', `/sales/${typedId}`);
  assert.equal(await stock('Gold'), goldBefore + 8);
  assert.equal((await db.get("SELECT COUNT(*) AS c FROM inventory_transactions WHERE run_id = ? AND type = 'out' AND log_trade_id IS NOT NULL", [mixed])).c, 1);
  // Deleting the purchase deletes typed sales and keeps the one from the log.
  await typedSale((await cargo(mixed))[0].id);
  await send('DELETE', `/trading/${(await cargo(mixed))[0].id}`);
  assert.deepEqual((await send('GET', `/sales/run/${mixed}`)).map((s: any) => [s.total_revenue, s.trading_entry_id]), [[1100, null]]);
  // Taking the purchase off the run leaves typed sales, which still name the cargo, so that they are listed.
  await send('POST', `/log-trades/${(await trades(mixed)).during[0].id}/run`, { runId: mixed });
  const mixedCargo = (await cargo(mixed))[0].id;
  await typedSale(mixedCargo);
  await send('DELETE', `/log-trades/${(await trades(mixed)).added.find((t: any) => t.side === 'buy').id}/run`);
  assert.equal((await send('GET', `/sales/run/${mixed}`)).find((s: any) => s.log_trade_id == null).trading_entry_id, mixedCargo);

  // ── A run in 5.0, typed in with a slip in the name and a rounded price ──
  const real = [
    '<2026-10-04T15:06:25.768Z> [Notice] <CEntityComponentCommodityUIProvider::SendCommodityBuyRequest> Sending SShopCommodityBuyRequest - playerId[1] shopId[990699694609] shopName[SCShop_AdminOffice_Nyx_SocialStation] kioskId[990699694608] price[82110.000000] shopPricePerCentiSCU[205.274994] resourceGUID[53513e3d-93cc-4079-b87b-cf20a4692661] autoLoading[0] quantity[400.000000 cSCU] Cargo Box Data: boxSize[4.000000] | unitAmount[1] [Team_CoreGameplayFeatures][Shops][UI]',
    place('15:09:31.558', 'AsteroidClusterBase_Nyx_Social_Keeger_002'), // opened after buying
    '<2026-10-04T15:15:59.457Z> [Notice] <Quantum Drive Arrived - Arrived at Final Destination> [ItemNavigation][CL][29700] | NOT AUTH | CNOU_Nomad_1031327057821[1031327057821]|CSCItemNavigation::OnQuantumDriveArrived|Quantum Drive has arrived at final destination [Team_CGP4][QuantumTravel]',
    place('15:19:06.784', 'Nyx_Levski'),
    '<2026-10-04T15:22:04.026Z> [Notice] <CEntityComponentCommodityUIProvider::SendCommoditySellRequest> Sending SShopCommoditySellRequest - playerId[1] shopId[990699055312] shopName[SCShop_Levski_CargoOffice_Commodities] kioskId[990699055310] amount[101200.000000] resourceGUID[53513e3d-93cc-4079-b87b-cf20a4692661] autoLoading[0] quantity[4] transactionMode[ResourceContainer] Cargo Box Data:  [boxSize[4] | unitAmount[1]] [Team_CoreGameplayFeatures][Shops][UI]',
  ];
  const slip = await newRun('15', '16');
  await send('POST', '/trading', { runId: slip, commodity: 'Dymmantium', boxQuantity: 1, scuPerBox: 4, buyPricePerUnit: 82200 });
  assert.deepEqual(await load(...real), { found: 2, added: 1 }, 'the purchase is not added twice');
  assert.deepEqual((await cargo(slip)).map((e: any) => [e.sold_quantity, e.revenue, e.status]), [[4, 101200, 'sold']]);
  assert.equal(await stock('Dymmantium'), 0);
  assert.deepEqual((await trades(slip)).during.map((t: any) => [t.location, t.maybe_by_hand]), [["People's Service Station Delta", true]]);
  assert.equal((await trades(slip)).added[0].location, 'Levski');

  const auto = await newRun('17', '18');
  await load(...real.map(l => l.replace('T15:', 'T17:')));
  assert.deepEqual((await cargo(auto)).map((e: any) => [e.commodity, e.quantity_bought, e.box_quantity, e.total_cost, e.buy_location, e.sold_quantity, e.status]),
    [['Dymantium', 4, 1, 82110, "People's Service Station Delta", 4, 'sold']]);
  assert.equal((await run(auto)).profit, 19090, 'what the balance went up by');

  // The place of a trade that is on a run already is filled in too.
  const [boughtLater] = (await trades(auto)).added;
  await db.run('UPDATE log_trades SET location = NULL WHERE id = ?', [boughtLater.id]);
  await db.run('UPDATE trading_entries SET buy_location = NULL WHERE log_trade_id = ?', [boughtLater.id]);
  await load(...real.slice(0, 2).map(l => l.replace('T15:', 'T17:')));
  assert.equal((await cargo(auto))[0].buy_location, "People's Service Station Delta");

  assert.ok(sameCommodity('Aluminium', 'Aluminum'));
  assert.ok(!sameCommodity('Gold', 'Gild') && !sameCommodity('Gold', 'Gold (Ore)'));
  assert.ok(!sameCommodity('Tin (Ore)', 'Iron (Ore)'));

  // ── What the log doesn't say ──
  const unknown = await newRun('11', '12');
  assert.deepEqual(await load(sell('11:10:00.000', GOLD, 1, 242550, 'Entities'), buy('11:20:00.000', NEW_ONE, 8, 777)), { found: 2, added: 0 });
  const [pieces, unnamed] = (await trades(unknown)).during;
  assert.equal((await call('POST', `/log-trades/${pieces.id}/run`, { runId: unknown })).status, 409);
  await send('POST', `/log-trades/${pieces.id}/run`, { runId: unknown, scu: 2 });
  assert.equal((await run(unknown)).revenue, 242550);
  assert.equal(unnamed.commodity, null);
  await settleTrades(gameId);
  assert.equal(asked, 1, 'does not keep asking without internet');
  wiki = 'Brand New Metal';
  const realNow = Date.now;
  Date.now = () => realNow() + 2 * 3_600_000;
  await settleTrades(gameId);
  Date.now = realNow;
  assert.equal((await cargo(unknown))[0].commodity, 'Brand New Metal');

  // ── Refusals ──
  const slow = await newRun('13', '14');
  await load(sell('13:10:00.000', GOLD, 8, 100), sell('13:20:00.000', GOLD, 8, 150), refused('13:20:20.000', 'Selling'), sell('13:30:00.000', GOLD, 8, 200), refused('13:31:00.000', 'Selling'));
  assert.equal((await run(slow)).revenue, 300, 'slow answers count, and unrelated ones do not');

  // ── The balance ──
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  const { id: active } = await send('POST', '/runs', { gameId, type: 'trading', startedAt: iso(now - 60_000) });
  const change = (amount: number) => db.run(
    'INSERT INTO balance_changes (run_id, amount, balance_after, occurred_at) VALUES (?, ?, 1, ?)', [active, amount, iso(now + 1000)]);
  await change(-4000);
  await change(-50);
  const live = buy('00:00:00.000', GOLD, 8, 4000).replace(/^<[^>]+>/, `<${iso(now)}>`);
  await load(live);
  assert.deepEqual((await send('GET', '/telemetry/changes')).map((c: any) => c.amount), [-50], 'no question while the trade is checked');
  assert.equal((await cargo(active)).length, 0, 'the terminal can still refuse');
  await settleTrades(gameId, now + 6000);
  assert.equal((await cargo(active)).length, 1);
  assert.equal((await db.get('SELECT status FROM balance_changes WHERE amount = -4000')).status, 'logged');
  await load(live, live.replace(/ \[Notice\].*/, refused('00:00:00.000', 'Buying').replace(/^<[^>]+>/, '')));
  assert.equal((await cargo(active)).length, 0, 'a late refusal takes the trade off again');

  // ── Money from before a full wipe is gone ──
  await db.run("INSERT INTO wipes (game_id, wiped_at, blueprints, items, ships, removed, created_at) VALUES (1, ?, 1, 1, 1, '{}', '')", [`${day}T20:00:00.000Z`]);
  assert.deepEqual(await load(buy('19:00:00.000', GOLD, 8, 1), buy('21:00:00.000', GOLD, 8, 1)), { found: 1, added: 0 });
  // And nothing from a test version counts.
  assert.deepEqual((await send('POST', '/missions/import-log', { gameId, lines: ['[Trace] Environment:   PTU', buy('22:00:00.000', GOLD, 8, 1)] })).trades, { found: 0, added: 0 });

  server.close();
  console.log('ok');
  process.exit(0);
}

main().catch(err => { console.error(err); process.exit(1); });
