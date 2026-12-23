import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { createToken, fetchLinkedMember, fetchServerDetails } from '../lib/orgClient';
import { memberProblem, NOT_LINKED } from '../lib/member';

export const data = new SlashCommandBuilder()
  .setName('token')
  .setDescription('Get your own token for Quantum Ledger, which replaces the one you had');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const problem = memberProblem(interaction);
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral }); // only they can see the reply

  const member = await fetchLinkedMember(interaction.user.id);
  if (!member) {
    await interaction.editReply(NOT_LINKED);
    return;
  }
  const { serverUrl, serverId } = await fetchServerDetails(); // first, because a new token ends the old one
  const { token, replaced } = await createToken(member.id);
  // The app reads these lines when they are pasted into it. Version 2.0 has a field for each.
  const lines = [
    `Your handle: ${member.username}`,
    serverUrl && `Server URL: ${serverUrl}`,
    `Server ID: ${serverId}`,
    `Auth token: ${token}`,
  ].filter(Boolean).join('\n');
  await interaction.editReply(
    `Copy these lines:\n\`\`\`\n${lines}\n\`\`\`\n` +
      'In Quantum Ledger, open **Settings → Org sync**, tick **Share with my org**, paste them into any of the fields and save. ' +
      (serverUrl ? '' : 'Ask an officer for the Server URL. ') +
      'Until you do, your app can\'t sync, because nobody can upload under your name without this token.' +
      (replaced ? ' Your earlier token has stopped working.' : '') +
      '\n\nDon\'t share it. This message is only shown to you, and `/token` makes a new one if you lose it.',
  );
}
