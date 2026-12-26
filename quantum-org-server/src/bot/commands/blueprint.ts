import { SlashCommandBuilder, EmbedBuilder, ChatInputCommandInteraction } from 'discord.js';
import { fetchBlueprints, BlueprintEntry, whyEmpty } from '../lib/orgClient';
import { plain, truncate } from '../lib/format';
import { findClosest } from '../lib/match';
import { blueprintsView } from '../views';

const MAX_FIELD_LENGTH = 1024;

export const data = new SlashCommandBuilder()
  .setName('blueprint')
  .setDescription('Show unlocked org blueprints, or who has unlocked a specific one')
  .addStringOption((option) =>
    option
      .setName('name')
      .setDescription('Blueprint name to search for (closest match is used)')
      .setRequired(false),
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();

  const query = interaction.options.getString('name');
  if (!query) {
    await interaction.editReply(await blueprintsView());
    return;
  }

  const blueprints = await fetchBlueprints();
  if (!blueprints.length) {
    await interaction.editReply(await whyEmpty('blueprints', 'No blueprints discovered yet.'));
    return;
  }
  await interaction.editReply({ embeds: [buildMatchEmbed(query, findClosest(query, blueprints, (bp) => bp.product_name))] });
}

function buildMatchEmbed(query: string, match: BlueprintEntry): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(`📘 ${truncate(match.product_name, 200)}`)
    .setColor(0x5865f2)
    .addFields({ name: 'Unlocked by', value: truncate(plain(match.members.join(', ')), MAX_FIELD_LENGTH) })
    .setFooter({ text: 'Quantum Org Server' })
    .setTimestamp();

  if (match.product_name.toLowerCase() !== query.toLowerCase()) {
    embed.setDescription(`Closest match for "${plain(query)}"`);
  }

  return embed;
}
