import assert from 'node:assert/strict';
import { parseHangarExport } from './hangar';

// The fields HangarXPLOR's GetShipList writes for each ship.
const prospector = {
  ship_code: 'MISC_Prospector', ship_name: 'Rocky', manufacturer_code: 'MISC', manufacturer_name: 'MISC',
  lti: true, name: 'Prospector', warbond: false, entity_type: 'ship',
  pledge_id: '12345678', pledge_name: 'Standalone Ship - Prospector', pledge_date: 'Jan 02, 2024', pledge_cost: '$155.00 USD',
};

const [ship] = parseHangarExport(JSON.stringify([prospector]));
assert.equal(ship.name, 'Prospector');
assert.equal(ship.nickname, 'Rocky');
assert.equal(ship.type, 'mining');
assert.equal(ship.origin, 'pledge');
// What was paid stays in the file.
assert.doesNotMatch(JSON.stringify(ship), /155|12345678|2024/);

// Without a pledge id the file doesn't say where the ship came from.
assert.equal(parseHangarExport('{"shiplist":[{"name":"Cutlass Black"}]}')[0].origin, null);

assert.throws(() => parseHangarExport('Manufacturer, Ship, Lti'), /not a \.json file from HangarXPLOR/);
for (const other of ['null', '3', '{"items":[]}']) {
  assert.throws(() => parseHangarExport(other), /not a HangarXPLOR ship list/);
}
assert.throws(() => parseHangarExport('[]'), /no ships/);

console.log('hangar export: ok');
