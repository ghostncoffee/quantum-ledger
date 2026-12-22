import { getShipMetaByCode, type VehicleType } from './utils';

/** How a ship was acquired. A ship with no origin hasn't been labelled yet. */
export const SHIP_ORIGINS = { pledge: 'Pledge', in_game: 'In-game' } as const;
export type ShipOrigin = keyof typeof SHIP_ORIGINS;

export interface ImportedShip {
  name: string;
  nickname?: string;
  type: VehicleType;
  crew_min: number;
  crew_max: number;
  scu_capacity?: number;
  origin: ShipOrigin | null;
}

/**
 * Reads the ship list saved by HangarXPLOR's "Download JSON" button.
 *
 * HangarXPLOR builds it from the pledges page of the RSI website and gives every ship
 * the id of its pledge, so ships bought in game are never in it. A ship without that id
 * came from some other tool, and its origin is left open.
 */
export function parseHangarExport(text: string): ImportedShip[] {
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That is not a .json file from HangarXPLOR.');
  }
  const items = Array.isArray(parsed) ? parsed : parsed?.shiplist;
  if (!Array.isArray(items)) throw new Error('That is not a HangarXPLOR ship list.');

  const ships = items.flatMap((item: any): ImportedShip[] => {
    const name = String(item?.name || item?.ship_name || '').trim();
    if (!name) return [];
    const givenName = String(item.ship_name || '').trim();
    const meta = getShipMetaByCode(String(item.ship_code || ''), name);
    return [{
      name,
      nickname: givenName && givenName !== name ? givenName : undefined,
      type: meta.type,
      crew_min: meta.crewMin,
      crew_max: meta.crewMax,
      scu_capacity: meta.scuCapacity || undefined,
      origin: item.pledge_id ? 'pledge' : null,
    }];
  });
  if (ships.length === 0) throw new Error('The file contained no ships.');
  return ships;
}
