import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { memberProblem } from '../lib/member';
import { fetchServerDetails } from '../lib/orgClient';

export const data = new SlashCommandBuilder()
  .setName('servername')
  .setDescription('Get the org server\'s address, and how to connect Quantum Ledger to it');

/** Anyone in the Discord server can use this, so it never shows a token. */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const problem = memberProblem(interaction);
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const { serverUrl, serverId } = await fetchServerDetails();
  if (!serverUrl) {
    await interaction.editReply(
      'Nobody has filled in the server\'s address yet. Ask an officer to do that in the org server\'s dashboard, under **Settings → Secure connection**.');
    return;
  }
  await interaction.editReply(
    `The org server:\n\`\`\`\nServer URL: ${serverUrl}\nServer ID: ${serverId}\n\`\`\`\n` +
      '**To connect Quantum Ledger**\n' +
      '1. Use `/link` with your in-game name, and wait until an officer approves it.\n' +
      '2. Use `/token`. It gives you everything to fill in, including your own token.\n' +
      '3. In the app, open **Settings → Org sync** and tick **Share with my org**. Paste what `/token` gave you and choose **Connect**.\n\n' +
      'Only you can see this message.',
  );
}
