import { findShip, isOldGuess } from './ships';

/** Replaces what an old app made up, and fills in what nobody entered. Null if the ship isn't known. */
export function correctCargo<T extends { name: string; type: string; scu_capacity?: number | null }>(ship: T) {
  const known = findShip(ship.name);
  const made = isOldGuess(ship);
  return {
    ...ship,
    type: made && known ? known.type : ship.type,
    scu_capacity: (made ? null : ship.scu_capacity) || (known?.scu ?? null),
  };
}
