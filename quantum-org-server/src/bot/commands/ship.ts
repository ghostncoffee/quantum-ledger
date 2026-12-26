import { SlashCommandBuilder, EmbedBuilder, ChatInputCommandInteraction } from 'discord.js';
import { fetchFleet, whyEmpty } from '../lib/orgClient';
import { joinWithLimit, plain, truncate } from '../lib/format';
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
    await interaction.editReply(await whyEmpty('ships', 'No ships registered yet.'));
    return;
  }

  const ship = findClosest(query, ships, (s) => s.name);

  const lines = ship.owners.map((o) => `${plain(o.username)}${o.count > 1 ? ` ×${o.count}` : ''}`);
  if (!ship.owners.length) lines.push('The org\'s fleet is anonymous, so owners aren\'t shown.');
  if (ship.name.toLowerCase() !== query.toLowerCase()) {
    lines.unshift(`*Closest match for "${plain(query)}"*`, '');
  }

  const embed = new EmbedBuilder()
    .setTitle(`🚀 ${truncate(ship.name, 200)} — ${ship.count} in the org`)
    .setColor(EMBED_COLOR)
    .setDescription(joinWithLimit(lines, MAX_DESCRIPTION_LENGTH))
    .setFooter({ text: ship.scu_capacity > 0 ? `${ship.scu_capacity} SCU each` : 'Quantum Org Server' })
    .setTimestamp();

  await interaction.editReply({ embeds: [embed] });
}
