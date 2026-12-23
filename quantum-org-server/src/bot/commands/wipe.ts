import {
  ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, ChatInputCommandInteraction, MessageFlags,
  PermissionFlagsBits, SlashCommandBuilder,
} from 'discord.js';
import { config } from '../config';
import { officerProblem } from '../lib/officer';
import { fetchWipeCounts, undoWipe, wipeGameData } from '../lib/orgClient';
import { parseLocalTime } from '../lib/time';

const CHOICES: Record<string, { name: string; back: string; blueprints: boolean; ships: boolean }> = {
  both: { name: 'Blueprints and ships', back: 'Blueprints and ships', blueprints: true, ships: true },
  blueprints: { name: 'Only blueprints', back: 'Blueprints', blueprints: true, ships: false },
  ships: { name: 'Only ships', back: 'Ships', blueprints: false, ships: true },
};

export const data = new SlashCommandBuilder()
  .setName('wipe')
  .setDescription('Officers: clear the org\'s blueprints and in-game ships after a game wipe, or undo that')
  .addSubcommand((sub) =>
    sub
      .setName('clear')
      .setDescription('Clear what the wipe took. It shows what goes and asks you to confirm')
      .addStringOption((o) =>
        o.setName('what').setDescription('What the wipe took, if not everything (default: blueprints and ships)')
          .addChoices(...Object.entries(CHOICES).map(([value, { name }]) => ({ name, value }))))
      .addStringOption((o) =>
        o.setName('date').setDescription(`When the wipe was, like 2026-12-20 18:00, in ${config.timeZone} time (default: now)`)),
  )
  .addSubcommand((sub) => sub.setName('undo').setDescription('Undo the last wipe'));
// As with /members: hidden from everyone else, unless officers are recognised by a role Discord can't check.
if (!config.officerRoleId) data.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const problem = officerProblem(interaction);
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await (interaction.options.getSubcommand() === 'undo' ? undo(interaction) : askToClear(interaction));
}

async function undo(interaction: ChatInputCommandInteraction): Promise<void> {
  const undone = await undoWipe();
  const what = undone && CHOICES[undone.blueprints && undone.ships ? 'both' : undone.blueprints ? 'blueprints' : 'ships'].back;
  await interaction.editReply(what
    ? `The last wipe is undone. ${what} come back as members open their app, which needs version 2.0.`
    : 'There is no wipe to undo. Only the last one can be undone.');
}

async function askToClear(interaction: ChatInputCommandInteraction): Promise<void> {
  const typed = interaction.options.getString('date')?.trim();
  const wipedAt = typed ? parseLocalTime(/^[\d-]+$/.test(typed) ? `${typed} 00:00` : typed, config.timeZone) : new Date();
  if (!wipedAt || wipedAt.getTime() > Date.now()) {
    await interaction.editReply(wipedAt
      ? 'That date is still to come. Run this once the game has been wiped.'
      : `I can't read that date. Write it like \`2026-12-20\` or \`2026-12-20 18:00\`, in ${config.timeZone} time.`);
    return;
  }

  const clear = interaction.options.getString('what') ?? 'both';
  const choice = CHOICES[clear];
  const { counts } = await fetchWipeCounts(wipedAt.toISOString());
  const when = `<t:${Math.floor(wipedAt.getTime() / 1000)}:f>`;
  const lines = [
    choice.blueprints && `**${counted(counts.blueprints, 'blueprint')}** from before ${when}, over all members.`,
    choice.ships && `**${counted(counts.ships, 'ship')}**. Members' apps send theirs again within a few minutes while they're open, ` +
      'without the in-game ships from before the wipe. That needs version 2.1 of the app. Older ones can send wiped ships back.',
  ].filter(Boolean).map((line) => `- ${line}`);
  await interaction.editReply({
    content: `**Clear this from the org server?**\n${lines.join('\n')}\n\n` +
      'Sessions, leaderboards, totals, members and operations stay. What members have in their own app stays too.',
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`wipe:confirm:${clear}:${wipedAt.getTime()}`).setLabel('Clear').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('wipe:cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
    )],
  });
}

export async function handleWipeButton(interaction: ButtonInteraction): Promise<void> {
  const problem = officerProblem(interaction); // they may have lost the role since
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferUpdate();
  const [, action, clear, time] = interaction.customId.split(':');
  if (action !== 'confirm') {
    await interaction.editReply({ content: 'Nothing was cleared.', components: [] });
    return;
  }
  const { blueprints, ships } = CHOICES[clear];
  const cleared = await wipeGameData({ wipedAt: new Date(Number(time)).toISOString(), blueprints, ships });
  const done = [blueprints && counted(cleared.blueprints, 'blueprint'), ships && counted(cleared.ships, 'ship')].filter(Boolean);
  await interaction.editReply({
    content: `Cleared ${done.join(' and ')}. To undo this, use \`/wipe undo\`.`,
    components: [],
  });
}
