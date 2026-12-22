"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NOT_LINKED = void 0;
exports.memberProblem = memberProblem;
const config_1 = require("../config");
exports.NOT_LINKED = 'Use `/link` with your Quantum Ledger handle first. An officer then confirms it.';
/** Why personal commands can't be used here, or null if they can. */
function memberProblem(interaction) {
    if (!config_1.config.orgServerAdminToken)
        return 'This needs `ORG_SERVER_ADMIN_TOKEN` in the bot\'s `.env`.';
    if (config_1.config.guildId && interaction.guildId !== config_1.config.guildId)
        return 'This only works in the org\'s own Discord server.';
    return null;
}
