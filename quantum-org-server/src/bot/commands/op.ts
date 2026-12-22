import {
  AutocompleteInteraction, ChatInputCommandInteraction, EmbedBuilder, GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, escapeMarkdown,
} from 'discord.js';
import { config } from '../config';
import { cancelOp, createOp, fetchOps, OpRole, saveOpPost } from '../lib/orgClient';
import { joinWithLimit, truncate } from '../lib/format';
import { EMBED_COLOR } from '../lib/labels';
import { logger } from '../../lib/logger';
import { officerProblem } from '../lib/officer';
import { parseLocalTime } from '../lib/time';
import { buildOp, discordTime } from '../ops';

const DEFAULT_ROLES = 'Pilot, Gunner, Crew';
const DEFAULT_HOURS = 2;

export const data = new SlashCommandBuilder()
  .setName('op')
  .setDescription('Org operations')
  .addSubcommand((sub) => sub.setName('list').setDescription('Show upcoming operations'))
  .addSubcommand((sub) =>
    sub
      .setName('create')
      .setDescription('Officers: plan an operation and post its sign-up in this channel')
      .addStringOption((o) => o.setName('title').setDescription('What you are doing').setRequired(true).setMaxLength(80))
      .addStringOption((o) =>
        o.setName('start').setDescription(`Like 2026-12-27 20:00, in ${config.timeZone} time`).setRequired(true))
      .addStringOption((o) =>
        o.setName('roles').setDescription(`Like "Pilot:2, Gunner:4, Medic", with optional limits (default: ${DEFAULT_ROLES})`))
      .addStringOption((o) => o.setName('description').setDescription('Anything people should know').setMaxLength(1000))
      .addNumberOption((o) =>
        o.setName('hours').setDescription(`How long it takes (default: ${DEFAULT_HOURS})`).setMinValue(0.5).setMaxValue(72)),
  )
  .addSubcommand((sub) =>
    sub
      .setName('cancel')
      .setDescription('Officers: cancel an operation')
      .addStringOption((o) => o.setName('operation').setDescription('Which one').setRequired(true).setAutocomplete(true)),
  );

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const typed = interaction.options.getFocused().toLowerCase();
  const ops = await fetchOps();
  await interaction.respond(
    ops.filter((op) => op.title.toLowerCase().includes(typed)).slice(0, 25).map((op) => ({ name: op.title, value: op.id })),
  );
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const subcommand = interaction.options.getSubcommand();
  if (subcommand === 'list') return list(interaction);

  const problem = officerProblem(interaction);
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await (subcommand === 'create' ? create(interaction) : cancel(interaction));
}

async function list(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const lines = (await fetchOps()).map((op) => {
    const link = op.messageId ? `[${escapeMarkdown(op.title)}](https://discord.com/channels/${interaction.guildId}/${op.channelId}/${op.messageId})` : escapeMarkdown(op.title);
    return `**${link}** — ${discordTime(op.startsAt, 'f')}, ${op.signups.length} signed up`;
  });
  const embed = new EmbedBuilder()
    .setTitle('🎯 Upcoming Operations')
    .setColor(EMBED_COLOR)
    .setDescription(joinWithLimit(lines, 4096) || 'Nothing planned.');
  await interaction.editReply({ embeds: [embed] });
}

/** Reads "Pilot:2, Gunner" into roles, or returns what's wrong with it. */
export function parseRoles(text: string): OpRole[] | string {
  const roles: OpRole[] = [];
  for (const part of text.split(',').map((p) => p.trim()).filter(Boolean)) {
    const match = /^([^:]{1,40}?)\s*(?::\s*(\d{1,2}))?$/.exec(part);
    if (!match || match[2] === '0' || match[2] === '00') return `I can't read the role "${escapeMarkdown(part)}". Write it like \`Pilot\` or \`Pilot:2\`.`;
    if (roles.some((r) => r.name.toLowerCase() === match[1].toLowerCase())) return `The role "${escapeMarkdown(match[1])}" is in there twice.`;
    roles.push({ name: match[1], slots: match[2] ? Number(match[2]) : null });
  }
  if (!roles.length || roles.length > 8) return 'Give between one and eight roles.';
  return roles;
}

async function create(interaction: ChatInputCommandInteraction): Promise<void> {
  const channel = interaction.channel;
  if (!interaction.inCachedGuild() || !channel?.isSendable()) {
    await interaction.editReply("I can't post in this channel.");
    return;
  }
  const start = parseLocalTime(interaction.options.getString('start', true), config.timeZone);
  if (!start || start.getTime() <= Date.now()) {
    await interaction.editReply(
      start ? 'That start time has already passed.' : `I can't read that start time. Write it like \`2026-12-27 20:00\`, in ${config.timeZone} time.`);
    return;
  }
  const roles = parseRoles(interaction.options.getString('roles') ?? DEFAULT_ROLES);
  if (typeof roles === 'string') {
    await interaction.editReply(roles);
    return;
  }

  const title = interaction.options.getString('title', true);
  const description = interaction.options.getString('description') ?? '';
  const end = new Date(start.getTime() + (interaction.options.getNumber('hours') ?? DEFAULT_HOURS) * 3_600_000);
  const op = await createOp({ title, description, startsAt: start.toISOString(), endsAt: end.toISOString(), roles });

  let message;
  try {
    message = await channel.send({ ...buildOp(op), allowedMentions: { parse: [] } });
  } catch (err) {
    logger.error('Could not post an operation', err);
    await cancelOp(op.id);
    await interaction.editReply('I couldn\'t post in this channel. I need View Channel, Send Messages and Embed Links here.');
    return;
  }

  // The event puts it in the server's event list, but the sign-up works without it.
  let eventId: string | null = null;
  if (interaction.guild.members.me?.permissions.has(PermissionFlagsBits.CreateEvents)) {
    try {
      const event = await interaction.guild.scheduledEvents.create({
        name: title,
        description: truncate(`${description}\n\nSign up: ${message.url}`.trim(), 1000),
        scheduledStartTime: start,
        scheduledEndTime: end,
        privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
        entityType: GuildScheduledEventEntityType.External,
        entityMetadata: { location: truncate('name' in channel ? `#${channel.name}` : 'Discord', 100) },
      });
      eventId = event.id;
    } catch (err) {
      logger.error('Could not create a Discord event', err);
    }
  }
  await saveOpPost(op.id, { channelId: channel.id, messageId: message.id, eventId });

  await interaction.editReply(
    `Posted **${escapeMarkdown(title)}** for ${discordTime(op.startsAt, 'F')}. If that time is wrong, use \`/op cancel\` and plan it again.` +
      (eventId ? '' : '\n\nI couldn\'t add it to the server\'s events. That needs the **Create Events** permission.'),
  );
}

async function cancel(interaction: ChatInputCommandInteraction): Promise<void> {
  const wanted = interaction.options.getString('operation', true);
  const found = (await fetchOps()).find((op) => op.id === wanted || op.title.toLowerCase() === wanted.toLowerCase());
  if (!found) {
    await interaction.editReply('I can\'t find that operation. Pick one from the list.');
    return;
  }
  const op = await cancelOp(found.id);

  // Someone may have deleted either of these already.
  const channel = op.channelId ? interaction.client.channels.cache.get(op.channelId) : null;
  if (op.messageId && channel?.isTextBased()) {
    await channel.messages.edit(op.messageId, buildOp(op)).catch((err) => logger.warn(`Could not update a cancelled operation: ${err}`));
  }
  if (op.eventId) {
    await interaction.guild?.scheduledEvents.delete(op.eventId).catch((err) => logger.warn(`Could not delete an event: ${err}`));
  }
  await interaction.editReply(`Cancelled **${escapeMarkdown(op.title)}**. The people who signed up aren't notified.`);
}
