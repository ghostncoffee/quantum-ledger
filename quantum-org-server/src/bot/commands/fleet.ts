import { SlashCommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import { fleetView } from '../views';

export const data = new SlashCommandBuilder()
  .setName('fleet')
  .setDescription('Show all ships available across the org');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  await interaction.editReply(await fleetView());
}
