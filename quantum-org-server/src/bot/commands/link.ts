import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { plain } from '../lib/format';
import { requestLink } from '../lib/orgClient';
import { memberProblem } from '../lib/member';

export const data = new SlashCommandBuilder()
  .setName('link')
  .setDescription('Link your Discord account to your name in Quantum Ledger')
  .addStringOption((option) =>
    option.setName('name').setDescription('Your handle, as set in Quantum Ledger').setRequired(true).setMaxLength(64),
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const problem = memberProblem(interaction);
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const { result, username } = await requestLink(
    interaction.user.id,
    interaction.user.username,
    interaction.options.getString('name', true).trim(),
  );
  const name = `**${plain(username)}**`;
  const replies = {
    requested: `An officer now needs to confirm that you're ${name}. After that, \`/token\` and \`/me\` will work.`,
    already_linked: `You're already linked to ${name}.`,
    taken: `${name} is linked to someone else. If that's wrong, ask an officer.`,
    rejected: `${name} was removed from the org. Ask an officer to restore it.`,
  };
  await interaction.editReply(replies[result]);
}
