"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.data = void 0;
exports.execute = execute;
const discord_js_1 = require("discord.js");
const orgClient_1 = require("../lib/orgClient");
const format_1 = require("../lib/format");
const TYPE_EMOJI = {
    mining: '⛏️',
    trading: '📦',
    combat: '💥',
    multi: '🚀',
    other: '🔧',
};
const MAX_DESCRIPTION_LENGTH = 4096;
exports.data = new discord_js_1.SlashCommandBuilder()
    .setName('fleet')
    .setDescription('Show all ships available across the org');
async function execute(interaction) {
    await interaction.deferReply();
    const ships = await (0, orgClient_1.fetchFleet)();
    if (!ships.length) {
        await interaction.editReply('No ships registered yet.');
        return;
    }
    const totalShips = ships.reduce((sum, ship) => sum + ship.count, 0);
    const lines = ships.map((ship) => {
        const emoji = TYPE_EMOJI[ship.type] ?? '•';
        const scu = ship.scu_capacity > 0 ? ` (${ship.scu_capacity} SCU)` : '';
        return `${emoji} **${ship.count}×** ${ship.name}${scu}`;
    });
    const embed = new discord_js_1.EmbedBuilder()
        .setTitle(`🚀 Org Fleet — ${totalShips} ships, ${ships.length} types`)
        .setColor(0x5865f2)
        .setDescription((0, format_1.joinWithLimit)(lines, MAX_DESCRIPTION_LENGTH))
        .setFooter({ text: 'Quantum Org Server' })
        .setTimestamp();
    await interaction.editReply({ embeds: [embed] });
}
