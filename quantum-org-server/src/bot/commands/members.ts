import {
  AutocompleteInteraction, ChatInputCommandInteraction, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, escapeMarkdown,
} from 'discord.js';
import { config } from '../config';
import { fetchMembers, fetchRequests, setMemberStatus } from '../lib/orgClient';
import { officerProblem } from '../lib/officer';
import { buildRequests } from '../requests';

export const data = new SlashCommandBuilder()
  .setName('members')
  .setDescription('Officers: approve, remove or restore members')
  .addSubcommand((sub) => sub.setName('pending').setDescription('Show who is waiting for approval'))
  .addSubcommand((sub) =>
    sub
      .setName('remove')
      .setDescription('Hide a member and stop their personal token')
      .addStringOption((o) => o.setName('name').setDescription('Member name').setRequired(true).setAutocomplete(true)),
  )
  .addSubcommand((sub) =>
    sub
      .setName('restore')
      .setDescription('Bring back a removed member')
      .addStringOption((o) => o.setName('name').setDescription('Member name').setRequired(true).setAutocomplete(true)),
  );
// Discord hides the command from everyone else, unless officers are recognised by a role it can't check.
if (!config.officerRoleId) data.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

const matching = async (subcommand: string) => {
  const status = subcommand === 'restore' ? 'rejected' : 'approved';
  return (await fetchMembers()).filter((m) => m.status === status);
};

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  if (officerProblem(interaction)) {
    await interaction.respond([]);
    return;
  }
  const typed = interaction.options.getFocused().toLowerCase();
  const members = await matching(interaction.options.getSubcommand());
  await interaction.respond(
    members.filter((m) => m.username.toLowerCase().includes(typed)).slice(0, 25).map((m) => ({ name: m.username, value: m.username })),
  );
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const problem = officerProblem(interaction);
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const subcommand = interaction.options.getSubcommand();
  if (subcommand === 'pending') {
    const requests = await fetchRequests();
    await interaction.editReply(requests.length ? buildRequests(requests) : 'Nobody is waiting for approval.');
    return;
  }

  // An exact name only: a closest match could remove the wrong person.
  const name = interaction.options.getString('name', true);
  const member = (await matching(subcommand)).find((m) => m.username.toLowerCase() === name.trim().toLowerCase());
  if (!member) {
    await interaction.editReply(`There's no ${subcommand === 'restore' ? 'removed' : 'approved'} member called "${escapeMarkdown(name)}".`);
    return;
  }
  await setMemberStatus(member.id, subcommand === 'restore' ? 'approved' : 'rejected');
  await interaction.editReply(
    subcommand === 'restore'
      ? `**${escapeMarkdown(member.username)}** is a member again. If they had a personal token, they need a new one from \`/token\`.`
      : `**${escapeMarkdown(member.username)}** was removed. Their data is hidden but kept, so \`/members restore\` brings it back.`,
  );
}
