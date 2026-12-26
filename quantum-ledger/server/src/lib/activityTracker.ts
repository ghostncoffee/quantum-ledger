/** The activities the game reports. The same names as the run types. */
export type Activity = 'mining' | 'salvage';

export interface ActivityReading {
  activity: Activity | null;
  /** The ship the player controls. Null at a seat that doesn't control one. */
  ship: string | null;
  location: string | null;
  balance: number | null;
}

/** A moment the player switched to the activity, in ms since the epoch. */
export interface ActivityStart {
  at: number;
  balance: number | null;
}

export interface ActivitySession {
  activity: Activity;
  /** Where and in what the player did it last. Null while the game hasn't said. */
  ship: string | null;
  location: string | null;
  first: ActivityStart;
  latest: ActivityStart;
  ignored: boolean;
}

/** The mode must be on this long, so passing through it doesn't count. */
const SETTLE_MS = 5_000;
/** Flying to the next rock or unloading is part of the same session. A longer break isn't. */
export const SESSION_GAP_MS = 30 * 60_000;

/** Turns the seat's mode in each frame into sessions of mining or salvaging. */
export class ActivityTracker {
  private current: ActivitySession | null = null;
  private lastSeen = 0;
  private mode: { activity: Activity; since: number; settled: boolean } | null = null;

  read({ activity, ship, location, balance }: ActivityReading, now: number): void {
    if (!activity) {
      this.mode = null;
      return;
    }
    if (this.mode?.activity !== activity) this.mode = { activity, since: now, settled: false };
    if (now - this.mode.since < SETTLE_MS) return;

    let session = this.session(now);
    if (!this.mode.settled) {
      this.mode.settled = true;
      const start = { at: this.mode.since, balance };
      if (session?.activity === activity) session.latest = start;
      else session = { activity, ship: null, location: null, first: start, latest: start, ignored: false };
    }
    if (!session) return;
    this.current = session;
    this.lastSeen = now;
    session.ship = ship ?? session.ship;
    session.location = location ?? session.location;
  }

  /** Call when readings stop (menu, loading, disconnect). The session goes on if the player is back in time. */
  pause(): void {
    this.mode = null;
  }

  session(now: number): ActivitySession | null {
    return this.current && now - this.lastSeen <= SESSION_GAP_MS ? this.current : null;
  }

  /** Not asked about again until the player has taken a longer break from it. */
  ignore(activity: Activity): void {
    if (this.current?.activity === activity) this.current.ignored = true;
  }
}
