import { SlashCommandBuilder, EmbedBuilder, ChatInputCommandInteraction, escapeMarkdown } from 'discord.js';
import { fetchLeaderboard, StatsPeriod } from '../lib/orgClient';
import { formatAmount } from '../lib/format';
import { EMBED_COLOR, PERIOD_CHOICES, PERIOD_LABELS } from '../lib/labels';

const BOARDS: Record<string, string> = {
  sessions: 'Sessions',
  payout: 'Payout',
  hauling: 'Hauling',
  contract: 'Contracts',
  mining: 'Mining',
  salvage: 'Salvage',
  refining: 'Refining',
};
const MEDALS = ['🥇', '🥈', '🥉'];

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
  const metric = interaction.options.getString('board') ?? 'sessions';
  const period = (interaction.options.getString('period') ?? 'week') as StatsPeriod;

  await interaction.deferReply();

  const { unit, entries } = await fetchLeaderboard(metric, period);
  const lines = entries
    .filter((entry) => entry.value > 0)
    .map((entry, i) => `${MEDALS[i] ?? `**${i + 1}.**`} ${escapeMarkdown(entry.username)} — ${formatAmount(entry.value, unit)}`);

  const embed = new EmbedBuilder()
    .setTitle(`🏆 ${BOARDS[metric]} Leaderboard — ${PERIOD_LABELS[period]}`)
    .setColor(EMBED_COLOR)
    .setDescription(lines.join('\n') || 'Nothing logged for this period yet.')
    .setFooter({ text: 'Quantum Org Server' })
    .setTimestamp();

  await interaction.editReply({ embeds: [embed] });
}
