import {
  ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, EmbedBuilder, MessageFlags, StringSelectMenuBuilder,
  StringSelectMenuInteraction,
} from 'discord.js';
import { fetchLinkedMember, joinOp, leaveOp, Operation, OrgServerError, setOpShip } from './lib/orgClient';
import { plain, truncate } from './lib/format';
import { EMBED_COLOR } from './lib/labels';
import { config } from './config';

const NO_SHIP = 'none';
const MENTIONS_PER_MESSAGE = 60; // a message holds 2000 characters

/** Discord shows this in each reader's own time zone. */
export const discordTime = (iso: string, style: string) => `<t:${Math.floor(Date.parse(iso) / 1000)}:${style}>`;

export function buildOp(op: Operation) {
  const embed = new EmbedBuilder()
    .setTitle(`${op.cancelled ? '🚫 Cancelled: ' : '🎯 '}${op.title}`)
    .setColor(op.cancelled ? 0x80848e : EMBED_COLOR)
    .setDescription(
      [
        op.description,
        `🕗 ${discordTime(op.startsAt, 'F')} (${discordTime(op.startsAt, 'R')}), until ${discordTime(op.endsAt, 't')}`,
      ].filter(Boolean).join('\n\n'),
    )
    .setFooter({ text: `${op.signups.length} signed up` });

  const counts = op.roles.map((role) => op.signups.filter((s) => s.role === role.name));
  op.roles.forEach((role, i) => {
    const people = counts[i].map((s) => `<@${s.discordId}>${s.ship ? ` (${plain(s.ship)})` : ''}`);
    embed.addFields({
      name: `${role.name} — ${people.length}${role.slots ? ` / ${role.slots}` : ''}`,
      value: truncate(people.join('\n') || '—', 1024),
      inline: true,
    });
  });
  if (op.cancelled) return { embeds: [embed], components: [] };

  const roleButtons = op.roles.map((role, i) =>
    new ButtonBuilder()
      .setCustomId(`op:join:${op.id}:${i}`)
      .setLabel(role.name)
      .setStyle(ButtonStyle.Primary)
      .setDisabled(role.slots !== null && counts[i].length >= role.slots),
  );
  const components: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let i = 0; i < roleButtons.length; i += 5) {
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(roleButtons.slice(i, i + 5)));
  }
  components.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`op:ship:${op.id}`).setLabel('Bring a ship').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`op:leave:${op.id}`).setLabel('Leave').setStyle(ButtonStyle.Secondary),
    ),
  );
  return { embeds: [embed], components };
}

/** Pings everyone who signed up, and nobody else. Only a very large operation needs more than one message. */
export function buildReminder(op: Operation) {
  const link = `https://discord.com/channels/${config.guildId}/${op.channelId}/${op.messageId}`;
  const messages = [];
  for (let i = 0; i < op.signups.length; i += MENTIONS_PER_MESSAGE) {
    const users = op.signups.slice(i, i + MENTIONS_PER_MESSAGE).map((s) => s.discordId);
    messages.push({
      content: `⏰ **${plain(op.title)}** starts ${discordTime(op.startsAt, 'R')}: ${link}\n${users.map((id) => `<@${id}>`).join(' ')}`,
      allowedMentions: { users },
    });
  }
  return messages;
}

const displayName = (interaction: ButtonInteraction) =>
  interaction.inCachedGuild() ? interaction.member.displayName : interaction.user.displayName;

export async function handleOpButton(interaction: ButtonInteraction): Promise<void> {
  const [, action, id, role] = interaction.customId.split(':');

  if (action === 'ship') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const member = await fetchLinkedMember(interaction.user.id);
    if (!member) {
      await interaction.editReply('Use `/link` first, so the bot knows which ships are yours.');
    } else if (member.sharing?.ships === false) {
      await interaction.editReply('This org doesn\'t collect ships, so the bot can\'t list yours. You can say in this channel what you\'re bringing.');
    } else if (member.fleetIsAnonymous) {
      await interaction.editReply('The org\'s fleet is anonymous, so the bot can\'t list your ships. You can say in this channel what you\'re bringing.');
    } else if (!member.ships.length) {
      await interaction.editReply('There are no ships in your hangar yet. Add them in Quantum Ledger, with org sync on.');
    } else {
      const options = member.ships.slice(0, 24).map(({ name }) => ({ label: truncate(name, 100), value: truncate(name, 100) }));
      const menu = new StringSelectMenuBuilder()
        .setCustomId(`op:pick:${id}`)
        .setPlaceholder('Which ship are you bringing?')
        .addOptions(...options, { label: 'No ship', value: NO_SHIP });
      await interaction.editReply({ components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)] });
    }
    return;
  }

  await interaction.deferUpdate();
  try {
    const op = action === 'leave'
      ? await leaveOp(id, interaction.user.id)
      : await joinOp(id, interaction.user.id, displayName(interaction), Number(role));
    await interaction.editReply(buildOp(op));
  } catch (err) {
    // For example a role that filled up a moment ago
    if (!(err instanceof OrgServerError) || !err.reason) throw err;
    await interaction.followUp({ content: `${err.reason}.`, flags: MessageFlags.Ephemeral });
  }
}

export async function handleShipPick(interaction: StringSelectMenuInteraction): Promise<void> {
  await interaction.deferUpdate();
  const id = interaction.customId.split(':')[2];
  const ship = interaction.values[0] === NO_SHIP ? null : interaction.values[0];
  try {
    const op = await setOpShip(id, interaction.user.id, ship);
    await interaction.editReply({ content: ship ? `You're bringing your ${plain(ship)}.` : 'You\'re not bringing a ship.', components: [] });
    const channel = op.channelId ? interaction.client.channels.cache.get(op.channelId) : null;
    if (op.messageId && channel?.isTextBased()) await channel.messages.edit(op.messageId, buildOp(op));
  } catch (err) {
    if (!(err instanceof OrgServerError) || !err.reason) throw err;
    await interaction.editReply({ content: `${err.reason}.`, components: [] });
  }
}
