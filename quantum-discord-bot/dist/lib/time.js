"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseLocalTime = parseLocalTime;
/** Turns "2026-12-27 20:00" in a time zone into a Date, or null if it isn't a real time. */
function parseLocalTime(text, timeZone) {
    const match = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})$/.exec(text.trim());
    if (!match)
        return null;
    const [year, month, day, hour, minute] = match.slice(1).map(Number);
    const wanted = Date.UTC(year, month - 1, day, hour, minute);
    // The zone's offset depends on the moment itself, so correct the first guess twice.
    let guess = wanted;
    for (let i = 0; i < 2; i++)
        guess += wanted - wallClock(guess, timeZone);
    const isReal = minute < 60 && new Date(wanted).getUTCDate() === day && wallClock(guess, timeZone) === wanted;
    return isReal ? new Date(guess) : null;
}
/** What clocks in the zone show at this moment, as if it were UTC. */
function wallClock(time, timeZone) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    }).formatToParts(time);
    const get = (type) => Number(parts.find((p) => p.type === type)?.value);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
}
