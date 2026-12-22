export interface BalanceChange {
  amount: number;
  balanceAfter: number;
  /** When it moved, or null if it moved more than once before settling, so the amount is a mix. */
  changedAt: number | null;
}

/** A balance must hold this long before it counts, so a burst of purchases becomes one change. */
const SETTLE_MS = 3_000;
/** The API can't tell "0" from "not loaded yet", so a zero has to hold for much longer. */
const ZERO_SETTLE_MS = 30_000;

/** Turns the balance in each frame into settled readings and the changes between them. */
export class BalanceTracker {
  private player: string | null = null;
  private settled: { value: number; at: number } | null = null;
  private candidate: { value: number; since: number } | null = null;
  private hasBaseline = false;
  private moves = 0;

  /** Feeds one reading. Returns the change if a new balance has just settled. */
  read(player: string, value: number, now: number): BalanceChange | null {
    if (!player) return null; // the handle is empty until the server has sent the player's data
    if (player !== this.player) {
      this.player = player;
      this.settled = null;
      this.pause();
    }
    if (!this.candidate || this.candidate.value !== value) {
      this.candidate = { value, since: now };
      this.moves++;
    }
    if (now - this.candidate.since < (value === 0 ? ZERO_SETTLE_MS : SETTLE_MS)) return null;

    const previous = this.hasBaseline ? this.settled : null;
    this.settled = { value, at: now };
    this.hasBaseline = true;
    const changedAt = this.moves === 1 ? this.candidate.since : null;
    this.moves = 0;
    if (!previous || previous.value === value) return null;
    return { amount: value - previous.value, balanceAfter: value, changedAt };
  }

  /**
   * Call when readings stop (menu, loading, disconnect). The last balance stays available,
   * but the next one starts a new baseline: we can't say when it changed in between.
   */
  pause(): void {
    this.candidate = null;
    this.hasBaseline = false;
  }

  get latest(): { value: number; at: number } | null {
    return this.settled;
  }
}
