"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.discordTime = void 0;
exports.buildOp = buildOp;
exports.handleOpButton = handleOpButton;
exports.handleShipPick = handleShipPick;
const discord_js_1 = require("discord.js");
const orgClient_1 = require("./lib/orgClient");
const format_1 = require("./lib/format");
const labels_1 = require("./lib/labels");
const NO_SHIP = 'none';
/** Discord shows this in each reader's own time zone. */
const discordTime = (iso, style) => `<t:${Math.floor(Date.parse(iso) / 1000)}:${style}>`;
exports.discordTime = discordTime;
function buildOp(op) {
    const embed = new discord_js_1.EmbedBuilder()
        .setTitle(`${op.cancelled ? '🚫 Cancelled: ' : '🎯 '}${op.title}`)
        .setColor(op.cancelled ? 0x80848e : labels_1.EMBED_COLOR)
        .setDescription([
        op.description,
        `🕗 ${(0, exports.discordTime)(op.startsAt, 'F')} (${(0, exports.discordTime)(op.startsAt, 'R')}), until ${(0, exports.discordTime)(op.endsAt, 't')}`,
    ].filter(Boolean).join('\n\n'))
        .setFooter({ text: `${op.signups.length} signed up` });
    const counts = op.roles.map((role) => op.signups.filter((s) => s.role === role.name));
    op.roles.forEach((role, i) => {
        const people = counts[i].map((s) => `<@${s.discordId}>${s.ship ? ` (${(0, discord_js_1.escapeMarkdown)(s.ship)})` : ''}`);
        embed.addFields({
            name: `${role.name} — ${people.length}${role.slots ? ` / ${role.slots}` : ''}`,
            value: (0, format_1.truncate)(people.join('\n') || '—', 1024),
            inline: true,
        });
    });
    if (op.cancelled)
        return { embeds: [embed], components: [] };
    const roleButtons = op.roles.map((role, i) => new discord_js_1.ButtonBuilder()
        .setCustomId(`op:join:${op.id}:${i}`)
        .setLabel(role.name)
        .setStyle(discord_js_1.ButtonStyle.Primary)
        .setDisabled(role.slots !== null && counts[i].length >= role.slots));
    const components = [];
    for (let i = 0; i < roleButtons.length; i += 5) {
        components.push(new discord_js_1.ActionRowBuilder().addComponents(roleButtons.slice(i, i + 5)));
    }
    components.push(new discord_js_1.ActionRowBuilder().addComponents(new discord_js_1.ButtonBuilder().setCustomId(`op:ship:${op.id}`).setLabel('Bring a ship').setStyle(discord_js_1.ButtonStyle.Secondary), new discord_js_1.ButtonBuilder().setCustomId(`op:leave:${op.id}`).setLabel('Leave').setStyle(discord_js_1.ButtonStyle.Secondary)));
    return { embeds: [embed], components };
}
const displayName = (interaction) => interaction.inCachedGuild() ? interaction.member.displayName : interaction.user.displayName;
async function handleOpButton(interaction) {
    const [, action, id, role] = interaction.customId.split(':');
    if (action === 'ship') {
        await interaction.deferReply({ flags: discord_js_1.MessageFlags.Ephemeral });
        const member = await (0, orgClient_1.fetchLinkedMember)(interaction.user.id);
        if (!member) {
            await interaction.editReply('Use `/link` first, so the bot knows which ships are yours.');
        }
        else if (!member.ships.length) {
            await interaction.editReply('There are no ships in your hangar yet. Add them in Quantum Ledger, with org sync on.');
        }
        else {
            const options = member.ships.slice(0, 24).map(({ name }) => ({ label: (0, format_1.truncate)(name, 100), value: (0, format_1.truncate)(name, 100) }));
            const menu = new discord_js_1.StringSelectMenuBuilder()
                .setCustomId(`op:pick:${id}`)
                .setPlaceholder('Which ship are you bringing?')
                .addOptions(...options, { label: 'No ship', value: NO_SHIP });
            await interaction.editReply({ components: [new discord_js_1.ActionRowBuilder().addComponents(menu)] });
        }
        return;
    }
    await interaction.deferUpdate();
    try {
        const op = action === 'leave'
            ? await (0, orgClient_1.leaveOp)(id, interaction.user.id)
            : await (0, orgClient_1.joinOp)(id, interaction.user.id, displayName(interaction), Number(role));
        await interaction.editReply(buildOp(op));
    }
    catch (err) {
        // For example a role that filled up a moment ago
        if (!(err instanceof orgClient_1.OrgServerError) || !err.reason)
            throw err;
        await interaction.followUp({ content: `${err.reason}.`, flags: discord_js_1.MessageFlags.Ephemeral });
    }
}
async function handleShipPick(interaction) {
    await interaction.deferUpdate();
    const id = interaction.customId.split(':')[2];
    const ship = interaction.values[0] === NO_SHIP ? null : interaction.values[0];
    try {
        const op = await (0, orgClient_1.setOpShip)(id, interaction.user.id, ship);
        await interaction.editReply({ content: ship ? `You're bringing your ${(0, discord_js_1.escapeMarkdown)(ship)}.` : 'You\'re not bringing a ship.', components: [] });
        const channel = op.channelId ? interaction.client.channels.cache.get(op.channelId) : null;
        if (op.messageId && channel?.isTextBased())
            await channel.messages.edit(op.messageId, buildOp(op));
    }
    catch (err) {
        if (!(err instanceof orgClient_1.OrgServerError) || !err.reason)
            throw err;
        await interaction.editReply({ content: `${err.reason}.`, components: [] });
    }
}
