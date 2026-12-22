import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { createToken, fetchLinkedMember } from '../lib/orgClient';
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
  const { token, replaced } = await createToken(member.id);
  await interaction.editReply(
    `Your personal token:\n\`\`\`${token}\`\`\`\n` +
      'Paste it into **Settings** in Quantum Ledger as the org\'s **Auth token**, and save. ' +
      'Until you do, your app can\'t sync, because nobody can upload under your name without it.' +
      (replaced ? ' Your earlier token has stopped working.' : '') +
      '\n\nDon\'t share it. This message is only shown to you, and `/token` makes a new one if you lose it.',
  );
}
