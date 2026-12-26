import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DAY_MS = 24 * 3_600_000;
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogue-test-'));

// ── A stand-in for the wiki ──
const ship = (name: string, focus: string, type: string, cargo_capacity = 0) =>
  ({ name, slug: name, foci: [{ en_EN: focus }], type: { en_EN: type }, cargo_capacity, crew: { min: 1, max: 2 } });
const blueprint = (output_name: string, type: string) =>
  ({ key: `BP_${output_name}`, output_name, output: { type, type_label: type }, craft_time_label: '9 minutes', is_available_by_default: false,
    ingredients: [{ name: 'Agricium', quantity_scu: 0.36, quantity: null }, { name: 'Hadanite', quantity_scu: null, quantity: 7 }, { name: 'Unknown amount' }] });
let ships = [ship('Carrack', 'Expedition', 'exploration', 9999), ship('Newship', 'Heavy Salvage', 'industrial', 77)];
let blueprints = [blueprint('ADP Core', 'Char_Armor_Torso'), blueprint('FS-9 "Blacklist" LMG', 'WeaponPersonal'), blueprint('FS-9 Magazine (75 cap)', 'WeaponAttachment'),
  blueprint('Omnisky III Cannon', 'WeaponGun'), blueprint('FoxFire', 'QuantumDrive'), blueprint('Pitman Mining Laser', 'WeaponMining'), blueprint('Probe', 'Misc')];
let online = true;
let requests: string[] = [];
globalThis.fetch = (async (input: string) => {
  const url = new URL(input);
  requests.push(url.pathname);
  if (!online) throw new TypeError('fetch failed');
  const isShips = url.pathname.endsWith('/vehicles');
  const page = Number(url.searchParams.get(isShips ? 'page[number]' : 'page'));
  const all: object[] = isShips ? ships : blueprints;
  return Response.json({ data: all.slice((page - 1) * 2, page * 2), meta: { last_page: Math.ceil(all.length / 2) } });
}) as typeof fetch;

const realNow = Date.now;
const passTime = (ms: number) => { const now = Date.now() + ms; Date.now = () => now; };
const settle = () => new Promise(resolve => setTimeout(resolve, 50));
/** The module as it is after the program was started again. */
function restart(): typeof import('./catalogue') {
  delete require.cache[require.resolve('./catalogue')];
  const catalogue = require('./catalogue');
  requests = [];
  catalogue.startCatalogue(folder);
  return catalogue;
}

async function main(): Promise<void> {
  const errors = console.error;
  console.error = () => {};
  const before = require('./catalogue') as typeof import('./catalogue');
  await before.lookUpShips(['Newship']);
  assert.equal(requests.length, 0, 'nothing is downloaded before the start');

  online = false;
  let wiki = restart();
  await wiki.lookUpBlueprints(['Omnisky III Cannon']);
  assert.deepEqual(['ADP Core', 'FS-9 "Blacklist" LMG', 'Omnisky III Cannon', 'FoxFire', 'Unheard of'].map(wiki.blueprintCategory),
    ['armour', 'weapon', 'ship_weapon', 'ship_component', 'other'], 'without the wiki, the categories that came with this version');
  assert.ok(!fs.existsSync(path.join(folder, 'wiki-blueprints.json')));
  online = true;

  wiki = restart();
  await wiki.lookUpBlueprints(['ADP Core']); // waits for the first download
  await settle();
  assert.deepEqual(blueprints.map(b => wiki.blueprintCategory(b.output_name)),
    ['armour', 'weapon', 'attachment', 'ship_weapon', 'ship_component', 'ship_tool', 'other']);
  assert.equal(wiki.blueprintCategory('fs-9 “blacklist” lmg'), 'weapon');
  assert.equal(wiki.blueprintCategory('Unheard of'), 'other');
  for (const name of ['TS-25 Basara (2.5x Telescopic)', 'RD-1 Jaeger (1x Red Dot)', 'Tacit Suppressor2', 'Boomer Magazine (5 Cap)', 'FieldLite "Scorched" Flashlight']) {
    assert.equal(wiki.blueprintCategory(name), 'attachment', `${name}, which the wiki has no blueprint for`);
  }
  assert.deepEqual((await wiki.allBlueprints())[0].materials,
    [{ name: 'Agricium', quantity: 0.36, unit: 'SCU' }, { name: 'Hadanite', quantity: 7, unit: 'pieces' }]);

  // Amounts and types checked by hand win, and so does what someone picked or typed in.
  assert.equal(wiki.shipCargo({ name: 'Carrack' }), 456);
  assert.equal(wiki.shipCargo({ name: 'Newship' }), 77);
  assert.equal(wiki.shipCargo({ name: 'Newship', scu_capacity: 5 }), 5);
  assert.equal(wiki.shipCargo({ name: 'Unheard of', scu_capacity: 0 }), null);
  assert.equal(wiki.shipType({ name: 'Newship', type: 'other' }), 'salvage');
  assert.equal(wiki.shipType({ name: 'Newship', type: 'combat' }), 'combat');
  assert.equal(wiki.shipType({ name: 'Drake Vulture', type: 'other' }), 'salvage');

  // ── When it downloads ──
  wiki = restart();
  await wiki.lookUpShips(['Later', 'Vulture']);
  await settle();
  assert.equal(requests.length, 0, 'not at a start within a week, or for a new name within a day');
  assert.equal(wiki.shipType({ name: 'Newship', type: 'other' }), 'salvage', 'it is on disk');

  passTime(2 * DAY_MS);
  await wiki.lookUpShips(['Vulture']);
  assert.equal(requests.length, 0, 'ships known by hand need no download');
  ships = [...ships, ship('Later', 'Racing', 'competition')];
  await wiki.lookUpShips(['Later', 'My own name']);
  assert.equal(wiki.shipType({ name: 'Later', type: 'other' }), 'racing');
  assert.ok(requests.length > 0 && requests.every(url => url.endsWith('/vehicles')), 'only the list that lacks it');
  assert.ok(!fs.readFileSync(path.join(folder, 'wiki-ships.json'), 'utf8').includes('own name'));

  passTime(2 * DAY_MS);
  wiki = restart();
  await wiki.lookUpShips(['My own name']);
  assert.equal(requests.length, 0, 'a name the wiki never heard of is only asked for once');

  // ── Trouble ──
  passTime(8 * DAY_MS);
  online = false;
  wiki = restart();
  await settle();
  assert.equal(requests.length, 2, 'both are old');
  await wiki.lookUpShips(['Another']);
  assert.equal(requests.length, 2, 'not again right after a failure');
  assert.equal(wiki.shipType({ name: 'Later', type: 'other' }), 'racing', 'the old list stays in use');
  assert.equal((await wiki.allBlueprints()).length, 7);

  online = true;
  blueprints = blueprints.slice(0, 2);
  passTime(2 * 3_600_000);
  wiki.refreshCatalogue();
  await settle();
  assert.equal((await wiki.allBlueprints()).length, 7, 'a list that lost most of its entries is not used');

  fs.writeFileSync(path.join(folder, 'wiki-ships.json'), '{"format":1,"ent');
  wiki = restart();
  await settle();
  assert.equal(wiki.shipType({ name: 'Later', type: 'other' }), 'racing', 'a damaged file is downloaded again');

  const saved = JSON.parse(fs.readFileSync(path.join(folder, 'wiki-blueprints.json'), 'utf8'));
  fs.writeFileSync(path.join(folder, 'wiki-blueprints.json'), JSON.stringify({ ...saved, format: 1 }));
  wiki = restart();
  await settle();
  assert.deepEqual(new Set(requests), new Set(['/api/blueprints']), 'a list from before materials were kept is downloaded again');

  console.error = errors;
  Date.now = realNow;
  const other = path.join(__dirname, fs.existsSync(path.join(__dirname, 'anonymousFleet.ts'))
    ? '../../../quantum-ledger/server/src/lib' : '../../../../quantum-org-server/src/lib');
  for (const file of ['catalogue.ts', 'catalogue.test.ts', 'blueprintCategories.ts']) {
    assert.equal(fs.readFileSync(path.join(__dirname, file), 'utf8'), fs.readFileSync(path.join(other, file), 'utf8'),
      `${file} must be the same in the app and the org server`);
  }
  console.log('catalogue: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
