"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.data = void 0;
exports.execute = execute;
const discord_js_1 = require("discord.js");
const orgClient_1 = require("../lib/orgClient");
const format_1 = require("../lib/format");
const labels_1 = require("../lib/labels");
const MEDALS = ['🥇', '🥈', '🥉'];
exports.data = new discord_js_1.SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('Show the org top 10 for payout, mining, salvage and more')
    .addStringOption((option) => option
    .setName('board')
    .setDescription('What to rank by (defaults to sessions)')
    .addChoices(...Object.entries(labels_1.BOARDS).map(([value, name]) => ({ name, value }))))
    .addStringOption((option) => option.setName('period').setDescription('Time range (defaults to the last 7 days)').addChoices(...labels_1.PERIOD_CHOICES));
async function execute(interaction) {
    const metric = interaction.options.getString('board') ?? 'sessions';
    const period = (interaction.options.getString('period') ?? 'week');
    await interaction.deferReply();
    const { unit, entries } = await (0, orgClient_1.fetchLeaderboard)(metric, period);
    const lines = entries
        .filter((entry) => entry.value > 0)
        .map((entry, i) => `${MEDALS[i] ?? `**${i + 1}.**`} ${(0, discord_js_1.escapeMarkdown)(entry.username)} — ${(0, format_1.formatAmount)(entry.value, unit)}`);
    const embed = new discord_js_1.EmbedBuilder()
        .setTitle(`🏆 ${labels_1.BOARDS[metric]} Leaderboard — ${labels_1.PERIOD_LABELS[period]}`)
        .setColor(labels_1.EMBED_COLOR)
        .setDescription(lines.join('\n') || 'Nothing logged for this period yet.')
        .setFooter({ text: 'Quantum Org Server' })
        .setTimestamp();
    await interaction.editReply({ embeds: [embed] });
}
