import { ChatInputCommandInteraction, EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { fetchLinkedMember, notCollected } from '../lib/orgClient';
import { formatAmount, joinWithLimit, plain } from '../lib/format';
import { BOARDS, EMBED_COLOR } from '../lib/labels';
import { memberProblem, NOT_LINKED } from '../lib/member';

export const data = new SlashCommandBuilder().setName('me').setDescription('Show your own week, ranks and ships');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const problem = memberProblem(interaction);
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const member = await fetchLinkedMember(interaction.user.id);
  if (!member) {
    await interaction.editReply(NOT_LINKED);
    return;
  }
  const week = member.week.map((b) => `${BOARDS[b.metric]}: **${formatAmount(b.value, b.unit)}**, #${b.rank} in the org`);
  const ships = member.ships.map((s) => (s.count > 1 ? `${plain(s.name)} ×${s.count}` : plain(s.name)));

  const embed = new EmbedBuilder()
    .setTitle(`👤 ${member.username}`)
    .setColor(EMBED_COLOR)
    .addFields(
      { name: 'Last 7 days', value: member.sharing?.activity === false ? notCollected('activity') : week.join('\n') || 'Nothing logged yet' },
      { name: 'Ships', value: member.sharing?.ships === false ? notCollected('ships') : member.fleetIsAnonymous ? 'Not shown, because the org\'s fleet is anonymous' : joinWithLimit(ships, 1024) || 'None synced yet' },
      { name: 'Blueprints', value: member.sharing?.blueprints === false ? notCollected('blueprints') : String(member.blueprintCount) },
    )
    .setFooter({ text: 'Quantum Org Server' });
  await interaction.editReply({ embeds: [embed] });
}
