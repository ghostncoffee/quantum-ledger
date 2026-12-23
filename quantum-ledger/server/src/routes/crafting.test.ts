import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const realFetch = globalThis.fetch;
const blueprint = (output_name: string, ...ingredients: [string, number, number?][]) => ({
  output_name, output: { type: 'WeaponPersonal' },
  ingredients: ingredients.map(([name, quantity_scu, quantity]) => ({ name, quantity_scu: quantity ? null : quantity_scu, quantity: quantity ?? null })),
});
let online = false;
// A stand-in for the wiki
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  if (!String(input).startsWith('https://')) return realFetch(input, init);
  if (!online) throw new TypeError('fetch failed');
  return Response.json({ data: String(input).includes('/blueprints') ? [
    blueprint('Arclight Pistol', ['Agricium', 0.1], ['Hadanite', 0, 7], ['Quantainium', 0.02]),
    blueprint('Twin', ['Gold', 1]), blueprint('Twin', ['Gold', 2]),
    blueprint('Same', ['Gold', 1]), blueprint('Same', ['Gold', 1]),
  ] : [{ name: 'Aurora' }], meta: { last_page: 1 } });
}) as typeof fetch;

async function main(): Promise<void> {
  const folder = process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  await initDb();
  const catalogue = await import('../lib/catalogue');

  const app = express().use(express.json());
  for (const name of ['accounting', 'crafting', 'inventory', 'runs']) app.use(`/api/${name}`, (await import(`./${name}`)).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const request = (method: string, url: string, body?: object) =>
    fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await request(method, url, body);
    const data = await res.json();
    assert.ok(res.ok, `${method} ${url}: ${JSON.stringify(data)}`);
    return data;
  };
  const { id: gameId } = await db.get("SELECT id FROM games WHERE name = 'Star Citizen'");
  const { id: otherGame } = await db.get("SELECT id FROM games WHERE name = 'EVE Online'");
  const materials = (item: string, quantity = 1, game = gameId) =>
    send('GET', `/crafting/materials?gameId=${game}&item=${encodeURIComponent(item)}&quantity=${quantity}`);
  const stock = async () => (await send('GET', '/inventory')).map((i: any) => [i.item, i.location, i.quantity, i.unit_cost]);
  const jobs = () => send('GET', `/crafting/jobs?gameId=${gameId}`);
  const newJob = async (body: object) => (await send('POST', '/crafting/jobs', { gameId, outputQuantity: 1, ...body })).id;

  // Without the wiki, a job is made without materials and they can be typed in.
  const errors = console.error;
  console.error = () => {};
  const typed = await newJob({ outputItem: 'Arclight Pistol', fillMaterials: true });
  assert.deepEqual((await jobs())[0].inputs, []);
  await send('DELETE', `/crafting/jobs/${typed}`);
  online = true;
  catalogue.startCatalogue(folder);
  await catalogue.allBlueprints();

  // Agricium at two places, one of them priced. Another game's stock doesn't count.
  await send('POST', '/inventory', { gameId, item: 'Agricium', quantity: 0.15, unitCost: 100, location: 'Area18' });
  await send('POST', '/inventory', { gameId, item: 'agricium', quantity: 0.3, location: 'Orison' });
  await send('POST', '/inventory', { gameId, item: 'Agricium (Ore)', quantity: 50 });
  await send('POST', '/inventory', { gameId, item: 'Hadanite', quantity: 10, unitCost: 20 });
  await send('POST', '/inventory', { gameId, item: 'Quantanium', quantity: 1 });
  await send('POST', '/inventory', { gameId: otherGame, item: 'Hadanite', quantity: 999 });
  const before = await stock();

  assert.deepEqual(await materials('arclight pistol', 3), { ambiguous: false, materials: [
    { name: 'Agricium', quantity: 0.3, unit: 'SCU', inStock: 0.45, unitCost: 100 },
    { name: 'Hadanite', quantity: 21, unit: 'pieces', inStock: 10, unitCost: 20 },
    { name: 'Quantainium', quantity: 0.06, unit: 'SCU', inStock: 1, unitCost: null },
  ] });
  assert.deepEqual(await materials('Twin'), { ambiguous: true, materials: [] });
  assert.equal((await materials('Same')).materials.length, 1);
  assert.deepEqual(await materials('My own thing'), { ambiguous: false, materials: [] });
  assert.deepEqual(await materials('Arclight Pistol', 1, otherGame), { ambiguous: false, materials: [] });
  assert.deepEqual(await send('GET', '/crafting/material-names'), ['Agricium', 'Gold', 'Hadanite', 'Quantainium']);

  // ── Finish and undo ──
  const summary = async () => (await send('GET', `/accounting/summary?gameId=${gameId}`))[0];
  const totals = await summary();
  const job = await newJob({ outputItem: 'Arclight Pistol', outputQuantity: 4, fillMaterials: true });
  await send('POST', `/crafting/jobs/${job}/inputs`, { material: 'Agricium', quantityRequired: 0.01 });
  assert.deepEqual((await jobs())[0].inputs.map((i: any) => [i.material, i.quantity_required, i.unit, i.in_stock, i.total_cost]), [
    ['Agricium', 0.4, 'SCU', 0.45, 40], ['Hadanite', 28, 'pieces', 10, 560], ['Quantainium', 0.08, 'SCU', 1, null],
    ['Agricium', 0.01, 'SCU', 0.05, null], // what the first line leaves
  ]);
  await send('POST', `/crafting/jobs/${job}/finish`, { takeMaterials: true, addOutput: true });
  assert.equal((await request('POST', `/crafting/jobs/${job}/finish`, { takeMaterials: true })).status, 409, 'only once');
  const find = (rows: any[], item: string, place: string | null = null) => rows.find(r => r[0] === item && r[1] === place);
  let now = await stock();
  assert.equal(find(now, 'agricium', 'Orison')[2], 0);
  assert.equal(find(now, 'Agricium', 'Area18')[2], 0.04);
  assert.equal(find(now, 'Agricium (Ore)')[2], 50);
  assert.ok(now.some((r: any) => r[0] === 'Hadanite' && r[2] === 0) && now.some((r: any) => r[0] === 'Hadanite' && r[2] === 999));
  assert.equal(find(now, 'Quantanium')[2], 0.92);
  assert.deepEqual(find(now, 'Arclight Pistol'), ['Arclight Pistol', null, 4, 150]);
  assert.deepEqual(await summary(), totals, 'crafting moves no money: the materials were paid for when they were bought');

  const undone = await send('POST', `/crafting/jobs/${job}/undo`);
  assert.equal(undone.stock.length, 5);
  assert.equal((await request('POST', `/crafting/jobs/${job}/undo`)).status, 409);
  now = await stock();
  assert.deepEqual(now.filter((r: any) => r[0] !== 'Arclight Pistol'), before);
  assert.equal(find(now, 'Arclight Pistol')[2], 0);
  assert.equal((await jobs())[0].status, 'in_progress');

  // Without agreeing, nothing changes. And what was crafted and sold can't be taken back below zero.
  await send('POST', `/crafting/jobs/${job}/finish`, {});
  assert.deepEqual(await stock(), now);
  assert.deepEqual((await send('POST', `/crafting/jobs/${job}/undo`)).stock, []);
  await send('POST', `/crafting/jobs/${job}/finish`, { addOutput: true });
  const pistol = (await send('GET', '/inventory')).find((i: any) => i.item === 'Arclight Pistol');
  await send('POST', `/inventory/${pistol.id}/adjust`, { type: 'out', quantity: 3 });
  await send('POST', `/crafting/jobs/${job}/undo`);
  assert.equal(find(await stock(), 'Arclight Pistol')[2], 0);

  // A second batch at another cost changes the average, and undoing it brings the old one back.
  const cheap = await newJob({ outputItem: 'Mug' });
  await send('POST', `/crafting/jobs/${cheap}/inputs`, { material: 'Clay', quantityRequired: 1, costPerUnit: 10 });
  const dear = await newJob({ outputItem: 'Mug' });
  await send('POST', `/crafting/jobs/${dear}/inputs`, { material: 'Clay', quantityRequired: 1, costPerUnit: 30 });
  await send('POST', `/crafting/jobs/${cheap}/finish`, { addOutput: true });
  await send('POST', `/crafting/jobs/${dear}/finish`, { addOutput: true });
  assert.deepEqual(find(await stock(), 'Mug').slice(2), [2, 20]);
  await send('POST', `/crafting/jobs/${dear}/undo`);
  assert.deepEqual(find(await stock(), 'Mug').slice(2), [1, 10]);

  // Deleting a run undoes its crafting too.
  const start = await stock();
  const { id: runId } = await send('POST', '/runs', { gameId, type: 'crafting' });
  const inRun = await newJob({ runId, gameId: undefined, outputItem: 'Arclight Pistol', fillMaterials: true });
  assert.equal((await send('GET', `/crafting/run/${runId}`))[0].inputs[0].in_stock, 0.45);
  await send('POST', `/crafting/jobs/${inRun}/finish`, { takeMaterials: true, addOutput: true });
  assert.notDeepEqual(await stock(), start);
  await send('DELETE', `/runs/${runId}`);
  assert.deepEqual((await stock()).map((r: any) => r.slice(0, 3)), start.map((r: any) => r.slice(0, 3)));

  console.error = errors;
  console.log('crafting: ok');
}

main().then(() => process.exit(0), err => { console.log(err); process.exit(1); });
