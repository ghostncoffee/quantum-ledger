import { SlashCommandBuilder, EmbedBuilder, ChatInputCommandInteraction, escapeMarkdown } from 'discord.js';
import { fetchFleet } from '../lib/orgClient';
import { joinWithLimit, truncate } from '../lib/format';
import { EMBED_COLOR } from '../lib/labels';
import { findClosest } from '../lib/match';

const MAX_DESCRIPTION_LENGTH = 4096;

export const data = new SlashCommandBuilder()
  .setName('ship')
  .setDescription('Show who in the org owns a ship')
  .addStringOption((option) =>
    option
      .setName('name')
      .setDescription('Ship name to search for (closest match is used)')
      .setRequired(true),
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const query = interaction.options.getString('name', true);

  await interaction.deferReply();

  const ships = await fetchFleet();
  if (!ships.length) {
    await interaction.editReply('No ships registered yet.');
    return;
  }

  const ship = findClosest(query, ships, (s) => s.name);
  if (!ship.owners) {
    await interaction.editReply('Update Quantum Org Server to see who owns each ship.');
    return;
  }

  const lines = ship.owners.map((o) => `${escapeMarkdown(o.username)}${o.count > 1 ? ` ×${o.count}` : ''}`);
  if (ship.name.toLowerCase() !== query.toLowerCase()) {
    lines.unshift(`*Closest match for "${escapeMarkdown(query)}"*`, '');
  }

  const embed = new EmbedBuilder()
    .setTitle(`🚀 ${truncate(ship.name, 200)} — ${ship.count} in the org`)
    .setColor(EMBED_COLOR)
    .setDescription(joinWithLimit(lines, MAX_DESCRIPTION_LENGTH))
    .setFooter({ text: ship.scu_capacity > 0 ? `${ship.scu_capacity} SCU each` : 'Quantum Org Server' })
    .setTimestamp();

  await interaction.editReply({ embeds: [embed] });
}
