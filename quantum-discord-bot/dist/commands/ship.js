"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.data = void 0;
exports.execute = execute;
const discord_js_1 = require("discord.js");
const orgClient_1 = require("../lib/orgClient");
const format_1 = require("../lib/format");
const labels_1 = require("../lib/labels");
const match_1 = require("../lib/match");
const MAX_DESCRIPTION_LENGTH = 4096;
exports.data = new discord_js_1.SlashCommandBuilder()
    .setName('ship')
    .setDescription('Show who in the org owns a ship')
    .addStringOption((option) => option
    .setName('name')
    .setDescription('Ship name to search for (closest match is used)')
    .setRequired(true));
async function execute(interaction) {
    const query = interaction.options.getString('name', true);
    await interaction.deferReply();
    const ships = await (0, orgClient_1.fetchFleet)();
    if (!ships.length) {
        await interaction.editReply('No ships registered yet.');
        return;
    }
    const ship = (0, match_1.findClosest)(query, ships, (s) => s.name);
    if (!ship.owners) {
        await interaction.editReply('Update Quantum Org Server to see who owns each ship.');
        return;
    }
    const lines = ship.owners.map((o) => `${(0, discord_js_1.escapeMarkdown)(o.username)}${o.count > 1 ? ` ×${o.count}` : ''}`);
    if (ship.name.toLowerCase() !== query.toLowerCase()) {
        lines.unshift(`*Closest match for "${(0, discord_js_1.escapeMarkdown)(query)}"*`, '');
    }
    const embed = new discord_js_1.EmbedBuilder()
        .setTitle(`🚀 ${(0, format_1.truncate)(ship.name, 200)} — ${ship.count} in the org`)
        .setColor(labels_1.EMBED_COLOR)
        .setDescription((0, format_1.joinWithLimit)(lines, MAX_DESCRIPTION_LENGTH))
        .setFooter({ text: ship.scu_capacity > 0 ? `${ship.scu_capacity} SCU each` : 'Quantum Org Server' })
        .setTimestamp();
    await interaction.editReply({ embeds: [embed] });
}
