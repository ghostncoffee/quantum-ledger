"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildRequests = buildRequests;
exports.handleRequestButton = handleRequestButton;
const discord_js_1 = require("discord.js");
const orgClient_1 = require("./lib/orgClient");
const format_1 = require("./lib/format");
const labels_1 = require("./lib/labels");
const officer_1 = require("./lib/officer");
const MAX_WITH_BUTTONS = 5; // Discord allows five rows of buttons
const describe = (r) => r.kind === 'link'
    ? `**${(0, discord_js_1.escapeMarkdown)(r.username)}**: <@${r.id}> says this is them`
    : `**${(0, discord_js_1.escapeMarkdown)(r.username)}**: new member`;
/** A list of requests, with buttons to decide on the first five. */
function buildRequests(requests) {
    const count = requests.length;
    const more = count > MAX_WITH_BUTTONS ? `\n\nThe buttons are for the first ${MAX_WITH_BUTTONS}. Use \`/members pending\` for the rest.` : '';
    const embed = new discord_js_1.EmbedBuilder()
        .setTitle(count === 1 ? '👋 Someone is waiting for approval' : `👋 ${count} people are waiting for approval`)
        .setColor(labels_1.EMBED_COLOR)
        .setDescription((0, format_1.joinWithLimit)(requests.map(describe), 3000) + more)
        .setFooter({ text: 'Quantum Org Server' })
        .setTimestamp();
    const components = requests.slice(0, MAX_WITH_BUTTONS).map((r) => new discord_js_1.ActionRowBuilder().addComponents(new discord_js_1.ButtonBuilder()
        .setCustomId(`request:approve:${r.kind}:${r.id}`)
        .setLabel((0, format_1.truncate)(`Approve ${r.username}`, 80))
        .setStyle(discord_js_1.ButtonStyle.Success), new discord_js_1.ButtonBuilder()
        .setCustomId(`request:reject:${r.kind}:${r.id}`)
        .setLabel('Reject')
        .setStyle(discord_js_1.ButtonStyle.Danger)));
    return { embeds: [embed], components };
}
async function handleRequestButton(interaction) {
    // The message can be in a channel everyone reads, so check who clicked.
    const problem = (0, officer_1.officerProblem)(interaction);
    if (problem) {
        await interaction.reply({ content: problem, flags: discord_js_1.MessageFlags.Ephemeral });
        return;
    }
    await interaction.deferUpdate();
    const [, action, kind, id] = interaction.customId.split(':');
    const approve = action === 'approve';
    const decided = await (0, orgClient_1.decideRequest)(kind, id, approve);
    const embed = discord_js_1.EmbedBuilder.from(interaction.message.embeds[0]);
    const result = decided
        ? `${approve ? '✅' : '❌'} **${(0, discord_js_1.escapeMarkdown)(decided.username)}** ${approve ? 'approved' : 'rejected'} by <@${interaction.user.id}>`
        : '☑️ One of these was already handled';
    embed.setDescription((0, format_1.truncate)(`${embed.data.description}\n${result}`, 4096));
    const isThisRequest = (component) => component.customId?.endsWith(`:${kind}:${id}`) ?? false;
    const remaining = interaction.message.components.filter((row) => row.type === discord_js_1.ComponentType.ActionRow && !row.components.some(isThisRequest));
    await interaction.editReply({ embeds: [embed], components: remaining });
    if (decided && approve && kind === 'link') {
        // They may not accept messages from the bot, and then an officer can still tell them.
        await interaction.client.users
            .send(id, `You're now linked to **${(0, discord_js_1.escapeMarkdown)(decided.username)}**. Use \`/token\` in the org's Discord server to get your own token for Quantum Ledger.`)
            .catch(() => { });
    }
}
