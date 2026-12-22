"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.data = void 0;
exports.execute = execute;
const discord_js_1 = require("discord.js");
const orgClient_1 = require("../lib/orgClient");
const format_1 = require("../lib/format");
const match_1 = require("../lib/match");
const MAX_DESCRIPTION_LENGTH = 4096;
const MAX_FIELD_LENGTH = 1024;
exports.data = new discord_js_1.SlashCommandBuilder()
    .setName('blueprint')
    .setDescription('Show unlocked org blueprints, or who has unlocked a specific one')
    .addStringOption((option) => option
    .setName('name')
    .setDescription('Blueprint name to search for (closest match is used)')
    .setRequired(false));
async function execute(interaction) {
    await interaction.deferReply();
    const blueprints = await (0, orgClient_1.fetchBlueprints)();
    if (!blueprints.length) {
        await interaction.editReply('No blueprints discovered yet.');
        return;
    }
    const query = interaction.options.getString('name');
    const embed = query
        ? buildMatchEmbed(query, (0, match_1.findClosest)(query, blueprints, (bp) => bp.product_name))
        : buildListEmbed(blueprints);
    await interaction.editReply({ embeds: [embed] });
}
function buildListEmbed(blueprints) {
    const lines = blueprints.map((bp) => `**${bp.product_name}** — ${bp.members.join(', ')}`);
    return new discord_js_1.EmbedBuilder()
        .setTitle(`📘 Org Blueprints — ${blueprints.length} unlocked`)
        .setColor(0x5865f2)
        .setDescription((0, format_1.joinWithLimit)(lines, MAX_DESCRIPTION_LENGTH))
        .setFooter({ text: 'Quantum Org Server' })
        .setTimestamp();
}
function buildMatchEmbed(query, match) {
    const embed = new discord_js_1.EmbedBuilder()
        .setTitle(`📘 ${match.product_name}`)
        .setColor(0x5865f2)
        .addFields({ name: 'Unlocked by', value: (0, format_1.truncate)(match.members.join(', '), MAX_FIELD_LENGTH) })
        .setFooter({ text: 'Quantum Org Server' })
        .setTimestamp();
    if (match.product_name.toLowerCase() !== query.toLowerCase()) {
        embed.setDescription(`Closest match for "${query}"`);
    }
    return embed;
}
