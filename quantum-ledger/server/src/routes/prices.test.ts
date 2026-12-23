import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  const dataDir = process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const file = path.join(dataDir, 'uex-prices.json');
  const { initDb } = await import('../db');
  await initDb();

  const app = express().use(express.json());
  app.use('/api/prices', (await import('./prices')).default);
  app.use('/api/settings', (await import('./settings')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  const realNow = Date.now;
  let hours = 0;
  Date.now = () => realNow() + hours * 60 * 60 * 1000;
  const daysAgo = (days: number) => Math.floor(realNow() / 1000) - days * 86_400;

  const row = (commodity_name: string, id_terminal: number, terminal_name: string, price_sell: number, days: number) =>
    ({ commodity_name, id_terminal, terminal_name, price_sell, price_buy: 1, date_modified: daysAgo(days) });
  let gold = 6000;
  const answers: Record<string, () => object[]> = {
    commodities_prices_all: () => [
      row('Gold', 1, 'TDD Area 18', gold, 1),
      row('Gold', 6, 'Admin Ruin 2', 5000, 3),
      row('Gold', 2, 'Admin Ruin', 5000, 2),
      row('Gold', 3, 'Old Outpost', 9000, 90), // higher, but nobody confirmed it lately
      row('Gold', 4, 'Closed Shop', 9999, 0),
      row('Gold', 5, 'Only sells it', 0, 0),
    ],
    commodities_raw_prices_all: () => [row('Gold (Ore)', 1, 'TDD Area 18', 700, 1)],
    terminals: () => [
      { id: 1, star_system_name: 'Stanton', is_available_live: 1 },
      { id: 2, star_system_name: 'Pyro', is_available_live: 1 },
      { id: 4, star_system_name: 'Stanton', is_available_live: 0 },
    ],
  };

  // Stands in for UEX. Requests to the app itself go through.
  const realFetch = globalThis.fetch;
  const requests: { resource: string; init: any }[] = [];
  let online = false;
  let broken = '';
  globalThis.fetch = async (url: any, init?: any) => {
    if (String(url).startsWith(base)) return realFetch(url, init);
    const resource = String(url).replace('https://api.uexcorp.uk/2.0/', '');
    requests.push({ resource, init });
    if (!online) throw new TypeError('fetch failed');
    if (resource === broken) return Response.json({ status: 'requests_limit_reached' });
    return Response.json({ status: 'ok', data: answers[resource]() });
  };
  const prices = async (): Promise<any> => (await fetch(`${base}/prices/sell`)).json();
  const settled = async (): Promise<any> => {
    for (let i = 0; i < 100; i++) {
      const p = await prices();
      if (!p.refreshing) return p;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('still refreshing');
  };
  const setEnabled = (sellPricesEnabled: boolean) => fetch(`${base}/settings`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sellPricesEnabled }),
  });

  // Turned off: UEX isn't contacted.
  await setEnabled(false);
  assert.equal((await prices()).state, 'off');
  assert.equal(requests.length, 0);
  await setEnabled(true);

  // Offline without saved prices: no error, and no new attempt right away.
  assert.equal((await prices()).state, 'loading');
  assert.deepEqual(await settled(), { state: 'unavailable', refreshing: false, checkedAt: null, commodities: [] });
  await prices();
  assert.equal(requests.length, 2);

  // Online. One bad answer leaves everything as it was.
  online = true;
  broken = 'commodities_raw_prices_all';
  hours += 1;
  await prices();
  assert.equal((await settled()).state, 'unavailable');
  assert.equal(fs.existsSync(file), false);

  // The terminals are optional.
  broken = 'terminals';
  hours += 1;
  await prices();
  const withoutTerminals = await settled();
  assert.equal(withoutTerminals.state, 'ready');
  assert.equal(withoutTerminals.commodities[0].offers[0].system, null);

  broken = '';
  hours += 3;
  await prices();
  const ready = await settled();
  const offers = (p: any, name: string) => p.commodities.find((c: any) => c.name === name).offers
    .map((o: any) => [o.terminal, o.system, o.price]);
  assert.deepEqual(offers(ready, 'Gold'), [
    ['TDD Area 18', 'Stanton', 6000], ['Admin Ruin', 'Pyro', 5000], ['Admin Ruin 2', null, 5000], ['Old Outpost', null, 9000],
  ]);
  assert.deepEqual(offers(ready, 'Gold (Ore)'), [['TDD Area 18', 'Stanton', 700]]);
  assert.equal(ready.commodities[0].offers[0].reportedAt, daysAgo(1) * 1000);

  // Nothing about the user is sent, and there is no token.
  for (const { init } of requests) assert.deepEqual(Object.keys(init.headers).sort(), ['Accept', 'User-Agent']);

  // Saved on disk, and not asked for again within three hours.
  assert.ok(fs.existsSync(file));
  let before = requests.length;
  hours += 2;
  await prices();
  assert.equal(requests.length, before);

  // After that the saved prices are answered first, and the terminals aren't downloaded again.
  gold = 6500;
  hours += 2;
  const stale = await prices();
  assert.equal(stale.refreshing, true);
  assert.equal(offers(stale, 'Gold')[0][2], 6000);
  assert.equal(offers(await settled(), 'Gold')[0][2], 6500);
  assert.deepEqual(requests.slice(before).map(r => r.resource).sort(), ['commodities_prices_all', 'commodities_raw_prices_all']);

  // Offline later: the saved prices stay in use.
  online = false;
  hours += 4;
  await prices();
  const offline = await settled();
  assert.equal(offline.state, 'ready');
  assert.equal(offers(offline, 'Gold')[0][2], 6500);

  console.log('prices: ok');
}

main().then(() => process.exit(0), err => { console.log(err); process.exit(1); });
