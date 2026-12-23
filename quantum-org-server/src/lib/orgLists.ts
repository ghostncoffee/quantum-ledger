import { db } from '../db';
import { anonymousFleetShips, isFleetAnonymous } from './anonymousFleet';
import { blueprintCategory, lookUpBlueprints, lookUpShips, shipCargo, shipType } from './catalogue';

export interface OrgShip {
  name: string;
  type: string;
  /** 0 when it isn't known, which is what the bot and the dashboard expect. */
  scu_capacity: number;
  count: number;
  /** Empty while the fleet is anonymous. */
  owners: { username: string; count: number }[];
}

export interface OrgBlueprint {
  product_name: string;
  category: string;
  members: string[];
}

const details = (ship: { name: string; type: string; scu_capacity: number }) =>
  ({ type: shipType(ship), scu_capacity: shipCargo(ship) ?? 0 });

/** The ships of all approved members, one entry per model. */
export async function orgShips(): Promise<{ anonymous: boolean; ships: OrgShip[] }> {
  if (await isFleetAnonymous()) {
    const ships = await anonymousFleetShips();
    await lookUpShips(ships.map(ship => ship.name));
    return { anonymous: true, ships: ships.map(ship => ({ ...ship, ...details(ship), owners: [] })) };
  }
  const rows = await db.all(`
    SELECT sh.name, sh.type, m.username,
           COALESCE(MAX(sh.scu_capacity), 0) AS scu_capacity,
           COUNT(*) AS count
    FROM member_ships sh
    JOIN members m ON sh.member_id = m.id
    WHERE m.status = 'approved'
    GROUP BY sh.name, m.id
    ORDER BY count DESC, m.username
  `);
  const ships = new Map<string, OrgShip>();
  for (const { name, type, username, scu_capacity, count } of rows) {
    const ship: OrgShip = ships.get(name) ?? { name, type, scu_capacity: 0, count: 0, owners: [] };
    if (ship.type === 'other') ship.type = type; // someone else may have picked one
    ship.scu_capacity = Math.max(ship.scu_capacity, scu_capacity);
    ship.count += count;
    ship.owners.push({ username, count });
    ships.set(name, ship);
  }
  await lookUpShips([...ships.keys()]);
  return {
    anonymous: false,
    ships: [...ships.values()].map(ship => ({ ...ship, ...details(ship) })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

/** The blueprints of all approved members, each with its category and who has it. */
export async function orgBlueprints(): Promise<OrgBlueprint[]> {
  const rows = await db.all(`
    SELECT mb.product_name, GROUP_CONCAT(m.username, ',') AS members
    FROM member_blueprints mb
    JOIN members m ON mb.member_id = m.id
    WHERE m.status = 'approved'
    GROUP BY mb.product_name
    ORDER BY mb.product_name
  `);
  await lookUpBlueprints(rows.map(r => r.product_name));
  return rows.map(r => ({
    product_name: r.product_name,
    category: blueprintCategory(r.product_name),
    members: r.members ? String(r.members).split(',') : [],
  }));
}
