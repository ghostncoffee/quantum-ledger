"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.data = void 0;
exports.execute = execute;
const discord_js_1 = require("discord.js");
const index_1 = require("./index");
exports.data = new discord_js_1.SlashCommandBuilder()
    .setName('help')
    .setDescription('Show all available commands and what they do');
async function execute(interaction) {
    const embed = new discord_js_1.EmbedBuilder()
        .setTitle('🛰️ Quantum Discord Bot — Commands')
        .setColor(0x5865f2)
        .setDescription(index_1.commands.map((command) => `**/${command.data.name}** — ${command.data.description}`).join('\n'));
    await interaction.reply({ embeds: [embed] });
}
