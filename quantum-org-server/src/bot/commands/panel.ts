import { ChatInputCommandInteraction, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { logger } from '../../lib/logger';
import { config } from '../config';
import { officerProblem } from '../lib/officer';
import { fetchOrgSettings } from '../lib/orgClient';
import { buildPanel } from '../views';

export const data = new SlashCommandBuilder()
  .setName('panel')
  .setDescription('Officers: post buttons for the fleet, blueprints, leaderboard, operations and goals in this channel');
// As with /members: hidden from everyone else, unless officers are recognised by a role Discord can't check.
if (!config.officerRoleId) data.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const problem = officerProblem(interaction);
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const panel = buildPanel((await fetchOrgSettings()).clanName);
  try {
    // The channel is missing if the bot can't see it.
    if (!interaction.channel?.isSendable()) throw new Error('the bot cannot see this channel or post in it');
    await interaction.channel.send({ ...panel, allowedMentions: { parse: [] } });
  } catch (err) {
    logger.error('Could not post the panel', err);
    await interaction.editReply('I couldn\'t post in this channel. I need **View Channel**, **Send Messages** and **Embed Links** here.');
    return;
  }
  await interaction.editReply('Posted. Pin it if you want people to find it easily, and delete it like any other message if you no longer need it.');
}
