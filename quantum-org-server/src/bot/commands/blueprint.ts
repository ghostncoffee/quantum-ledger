import { SlashCommandBuilder, EmbedBuilder, ChatInputCommandInteraction } from 'discord.js';
import { fetchBlueprints, BlueprintEntry } from '../lib/orgClient';
import { joinWithLimit, plain, truncate } from '../lib/format';
import { findClosest } from '../lib/match';

const MAX_DESCRIPTION_LENGTH = 4096;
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

  const blueprints = await fetchBlueprints();

  if (!blueprints.length) {
    await interaction.editReply('No blueprints discovered yet.');
    return;
  }

  const query = interaction.options.getString('name');

  const embed = query
    ? buildMatchEmbed(query, findClosest(query, blueprints, (bp) => bp.product_name))
    : buildListEmbed(blueprints);

  await interaction.editReply({ embeds: [embed] });
}

function buildListEmbed(blueprints: BlueprintEntry[]): EmbedBuilder {
  const lines = blueprints.map((bp) => `**${plain(bp.product_name)}** — ${plain(bp.members.join(', '))}`);

  return new EmbedBuilder()
    .setTitle(`📘 Org Blueprints — ${blueprints.length} unlocked`)
    .setColor(0x5865f2)
    .setDescription(joinWithLimit(lines, MAX_DESCRIPTION_LENGTH))
    .setFooter({ text: 'Quantum Org Server' })
    .setTimestamp();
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
