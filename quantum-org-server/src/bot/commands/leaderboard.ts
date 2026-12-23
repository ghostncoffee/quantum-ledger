import { SlashCommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import { BOARDS, PERIOD_CHOICES } from '../lib/labels';
import { leaderboardView } from '../views';

export const data = new SlashCommandBuilder()
  .setName('leaderboard')
  .setDescription('Show the org top 10 for payout, mining, salvage and more')
  .addStringOption((option) =>
    option
      .setName('board')
      .setDescription('What to rank by (defaults to sessions)')
      .addChoices(...Object.entries(BOARDS).map(([value, name]) => ({ name, value }))),
  )
  .addStringOption((option) =>
    option.setName('period').setDescription('Time range (defaults to the last 7 days)').addChoices(...PERIOD_CHOICES),
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  await interaction.editReply(await leaderboardView(
    interaction.options.getString('board') ?? undefined,
    interaction.options.getString('period') ?? undefined,
  ));
}
