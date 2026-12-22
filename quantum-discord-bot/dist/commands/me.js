"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.data = void 0;
exports.execute = execute;
const discord_js_1 = require("discord.js");
const orgClient_1 = require("../lib/orgClient");
const format_1 = require("../lib/format");
const labels_1 = require("../lib/labels");
const member_1 = require("../lib/member");
exports.data = new discord_js_1.SlashCommandBuilder().setName('me').setDescription('Show your own week, ranks and ships');
async function execute(interaction) {
    const problem = (0, member_1.memberProblem)(interaction);
    if (problem) {
        await interaction.reply({ content: problem, flags: discord_js_1.MessageFlags.Ephemeral });
        return;
    }
    await interaction.deferReply({ flags: discord_js_1.MessageFlags.Ephemeral });
    const member = await (0, orgClient_1.fetchLinkedMember)(interaction.user.id);
    if (!member) {
        await interaction.editReply(member_1.NOT_LINKED);
        return;
    }
    const week = member.week.map((b) => `${labels_1.BOARDS[b.metric]}: **${(0, format_1.formatAmount)(b.value, b.unit)}**, #${b.rank} in the org`);
    const ships = member.ships.map((s) => (s.count > 1 ? `${s.name} ×${s.count}` : s.name));
    const embed = new discord_js_1.EmbedBuilder()
        .setTitle(`👤 ${member.username}`)
        .setColor(labels_1.EMBED_COLOR)
        .addFields({ name: 'Last 7 days', value: week.join('\n') || 'Nothing logged yet' }, { name: 'Ships', value: (0, format_1.joinWithLimit)(ships, 1024) || 'None synced yet' }, { name: 'Blueprints', value: String(member.blueprintCount) })
        .setFooter({ text: 'Quantum Org Server' });
    await interaction.editReply({ embeds: [embed] });
}
