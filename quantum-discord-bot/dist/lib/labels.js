"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BOARDS = exports.TYPE_EMOJI = exports.PERIOD_CHOICES = exports.PERIOD_LABELS = exports.EMBED_COLOR = void 0;
exports.EMBED_COLOR = 0x5865f2;
exports.PERIOD_LABELS = {
    today: 'Last 24 Hours',
    week: 'Last 7 Days',
    month: 'Last 30 Days',
    all_time: 'All Time',
};
exports.PERIOD_CHOICES = Object.keys(exports.PERIOD_LABELS).map((value) => ({
    name: exports.PERIOD_LABELS[value],
    value,
}));
exports.TYPE_EMOJI = {
    mining: '⛏️',
    hauling: '🚚',
    contract: '💥',
    salvage: '♻️',
    refining: '🔧',
    trading: '📦',
    crafting: '🛠️',
};
exports.BOARDS = {
    sessions: 'Sessions',
    payout: 'Payout',
    hauling: 'Hauling',
    contract: 'Contracts',
    mining: 'Mining',
    salvage: 'Salvage',
    refining: 'Refining',
};
