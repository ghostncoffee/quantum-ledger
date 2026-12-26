import { SlashCommandBuilder, EmbedBuilder, ChatInputCommandInteraction } from 'discord.js';
import { fetchClanStats, StatsPeriod, whyEmpty } from '../lib/orgClient';
import { capitalize, joinWithLimit, plain } from '../lib/format';
import { EMBED_COLOR, PERIOD_CHOICES, PERIOD_LABELS, TYPE_EMOJI } from '../lib/labels';

export const data = new SlashCommandBuilder()
  .setName('stats')
  .setDescription('Show org activity stats from Quantum Org Server')
  .addStringOption((option) =>
    option
      .setName('period')
      .setDescription('Time range (defaults to the last 7 days)')
      .addChoices(...PERIOD_CHOICES),
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const period = (interaction.options.getString('period') ?? 'week') as StatsPeriod;

  await interaction.deferReply();

  const stats = await fetchClanStats(period);

  const breakdown = stats.sessionsByType.length
    ? joinWithLimit(
        stats.sessionsByType.map((row) => `${TYPE_EMOJI[row.session_type] ?? '•'} ${plain(capitalize(row.session_type))} — ${row.count}`),
        1024,
      )
    : await whyEmpty('activity', 'No activity yet');

  const embed = new EmbedBuilder()
    .setTitle(`📊 Org Activity — ${PERIOD_LABELS[period]}`)
    .setColor(EMBED_COLOR)
    .addFields(
      { name: 'Sessions logged', value: String(stats.sessionCount), inline: true },
      { name: 'Active members', value: `${stats.activeMembers} / ${stats.memberCount}`, inline: true },
      { name: 'Activity breakdown', value: breakdown },
    )
    .setFooter({ text: `Quantum Org Server • ${period}` })
    .setTimestamp();

  await interaction.editReply({ embeds: [embed] });
}
