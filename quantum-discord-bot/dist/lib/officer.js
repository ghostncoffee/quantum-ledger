"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.officerProblem = officerProblem;
const discord_js_1 = require("discord.js");
const config_1 = require("../config");
/** Why this person can't use officer commands, or null if they can. */
function officerProblem(interaction) {
    if (!config_1.config.orgServerAdminToken) {
        return 'This needs `ORG_SERVER_ADMIN_TOKEN` in the bot\'s `.env`.';
    }
    // Someone could invite the bot to a server of their own, where they have every permission.
    if (!config_1.config.guildId)
        return 'This needs `DISCORD_GUILD_ID` in the bot\'s `.env`.';
    if (interaction.guildId !== config_1.config.guildId || !interaction.member) {
        return 'This only works in the org\'s own Discord server.';
    }
    const { roles } = interaction.member;
    const roleIds = Array.isArray(roles) ? roles : [...roles.cache.keys()];
    const isOfficer = interaction.memberPermissions?.has(discord_js_1.PermissionFlagsBits.ManageGuild) ||
        (config_1.config.officerRoleId !== null && roleIds.includes(config_1.config.officerRoleId));
    return isOfficer ? null : 'Only officers can do this.';
}
