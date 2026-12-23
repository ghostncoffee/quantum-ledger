import { ChatInputCommandInteraction, EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { config } from '../config';
import { plain } from '../lib/format';
import { EMBED_COLOR } from '../lib/labels';
import { officerProblem } from '../lib/officer';
import { fetchOrgSettings, fetchPostSettings, PostCategory, savePostSetting } from '../lib/orgClient';
import { isPostChannel, POST_PERMISSIONS } from '../lib/postChannel';

const POSTS: Record<PostCategory, string> = {
  summary: 'Weekly summary',
  blueprints: 'Blueprint unlocks',
  approvals: 'Approval requests',
};

export const data = new SlashCommandBuilder()
  .setName('settings')
  .setDescription('Officers: see and change the org server\'s settings')
  .addSubcommand((sub) => sub.setName('show').setDescription('Show the current settings, only to you'))
  .addSubcommand((sub) =>
    sub
      .setName('posts')
      .setDescription('Switch an automatic post on in this channel, or off')
      .addStringOption((o) =>
        o.setName('post').setDescription('Which one').setRequired(true)
          .addChoices(...Object.entries(POSTS).map(([value, name]) => ({ name, value }))))
      .addStringOption((o) =>
        o.setName('switch').setDescription('On posts it in the channel you use this in').setRequired(true)
          .addChoices({ name: 'On, in this channel', value: 'on' }, { name: 'Off', value: 'off' })),
  );
// As with /members: hidden from everyone else, unless officers are recognised by a role Discord can't check.
if (!config.officerRoleId) data.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const problem = officerProblem(interaction);
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await (interaction.options.getSubcommand() === 'posts' ? changePost(interaction) : show(interaction));
}

async function show(interaction: ChatInputCommandInteraction): Promise<void> {
  const [{ posts }, org] = await Promise.all([fetchPostSettings(), fetchOrgSettings()]);
  const postLines = Object.entries(POSTS).map(([category, name]) => {
    const { enabled, channelId } = posts[category as PostCategory];
    return `${name}: ${enabled ? `on, in <#${channelId}>` : 'off'}`;
  });
  const embed = new EmbedBuilder()
    .setTitle('⚙️ Org Server Settings')
    .setColor(EMBED_COLOR)
    .addFields(
      { name: 'Automatic posts', value: `${postLines.join('\n')}\nChange these with \`/settings posts\`.` },
      {
        name: 'Only in the dashboard',
        value: [
          `Org name: ${plain(org.clanName)}`,
          `Time zone: ${config.timeZone}`,
          `Officer role: ${config.officerRoleId ? `<@&${config.officerRoleId}>` : 'none, only people with Manage Server'}`,
          `Personal tokens only: ${org.personalTokensOnly === 'true' ? 'on' : 'off'}`,
        ].join('\n'),
      },
    );
  await interaction.editReply({ embeds: [embed] });
}

async function changePost(interaction: ChatInputCommandInteraction): Promise<void> {
  const category = interaction.options.getString('post', true) as PostCategory;
  const name = POSTS[category];

  if (interaction.options.getString('switch', true) === 'off') {
    const { posts } = await fetchPostSettings();
    await savePostSetting(category, { enabled: false, channelId: posts[category].channelId }); // the dashboard still suggests it
    await interaction.editReply(`**${name}** is off.`);
    return;
  }

  // The channel is missing if the bot can't see it.
  if (interaction.channel && !isPostChannel(interaction.channel)) {
    await interaction.editReply('I can only post in ordinary text channels. Use this in the one you want.');
    return;
  }
  if (!interaction.appPermissions.has(POST_PERMISSIONS)) {
    await interaction.editReply('I can\'t post in this channel. I need **View Channel**, **Send Messages** and **Embed Links** here.');
    return;
  }
  await savePostSetting(category, { enabled: true, channelId: interaction.channelId });
  const next = category === 'summary'
    ? ` The first one comes <t:${Math.floor(Date.parse((await fetchPostSettings()).nextSummaryAt) / 1000)}:F>.`
    : '';
  await interaction.editReply(`**${name}** is on, in this channel.${next}`);
}
