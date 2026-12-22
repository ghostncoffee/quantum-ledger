"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.data = void 0;
exports.execute = execute;
const discord_js_1 = require("discord.js");
const orgClient_1 = require("../lib/orgClient");
const format_1 = require("../lib/format");
const labels_1 = require("../lib/labels");
exports.data = new discord_js_1.SlashCommandBuilder()
    .setName('stats')
    .setDescription('Show org activity stats from Quantum Org Server')
    .addStringOption((option) => option
    .setName('period')
    .setDescription('Time range (defaults to the last 7 days)')
    .addChoices(...labels_1.PERIOD_CHOICES));
async function execute(interaction) {
    const period = (interaction.options.getString('period') ?? 'week');
    await interaction.deferReply();
    const stats = await (0, orgClient_1.fetchClanStats)(period);
    const breakdown = stats.sessionsByType.length
        ? stats.sessionsByType
            .map((row) => `${labels_1.TYPE_EMOJI[row.session_type] ?? '•'} ${(0, format_1.capitalize)(row.session_type)} — ${row.count}`)
            .join('\n')
        : 'No activity yet';
    const embed = new discord_js_1.EmbedBuilder()
        .setTitle(`📊 Org Activity — ${labels_1.PERIOD_LABELS[period]}`)
        .setColor(labels_1.EMBED_COLOR)
        .addFields({ name: 'Sessions logged', value: String(stats.sessionCount), inline: true }, { name: 'Active members', value: `${stats.activeMembers} / ${stats.memberCount}`, inline: true }, { name: 'Activity breakdown', value: breakdown })
        .setFooter({ text: `Quantum Org Server • ${period}` })
        .setTimestamp();
    await interaction.editReply({ embeds: [embed] });
}
