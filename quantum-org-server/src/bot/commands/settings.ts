import {
  ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, ChatInputCommandInteraction, EmbedBuilder, MessageFlags,
  PermissionFlagsBits, SlashCommandBuilder,
} from 'discord.js';
import { config } from '../config';
import { plain } from '../lib/format';
import { EMBED_COLOR } from '../lib/labels';
import { officerProblem } from '../lib/officer';
import { fetchOrgSettings, fetchPostSettings, OrgSettings, PostCategory, savePostSetting, setAnonymousFleet } from '../lib/orgClient';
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
  )
  .addSubcommand((sub) =>
    sub
      .setName('anonymous-fleet')
      .setDescription('Choose whether the org\'s ships show who owns them')
      .addStringOption((o) =>
        o.setName('switch').setDescription('On hides the owners').setRequired(true)
          .addChoices({ name: 'On, hide owners', value: 'on' }, { name: 'Off', value: 'off' })),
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
  switch (interaction.options.getSubcommand()) {
    case 'posts': return changePost(interaction);
    case 'anonymous-fleet': return changeAnonymousFleet(interaction);
    default: return show(interaction);
  }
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
      { name: 'Anonymous fleet', value: `${describeFleet(org)}\nChange this with \`/settings anonymous-fleet\`.` },
      {
        name: 'Only in the dashboard',
        value: [
          `Org name: ${plain(org.clanName)}`,
          `Time zone: ${config.timeZone}`,
          `Officer role: ${config.officerRoleId ? `<@&${config.officerRoleId}>` : 'none, only people with Manage Server'}`,
          `Collected from members: ${describeSharing(org)}`,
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

function describeSharing({ shareActivity, shareBlueprints, shareShips }: OrgSettings): string {
  const on = [[shareActivity, 'runs and earnings'], [shareBlueprints, 'blueprints'], [shareShips, 'ships']]
    .filter(([value]) => value !== 'false').map(([, name]) => name);
  return on.join(', ') || 'nothing';
}

/** Members can ask for this too, and the fleet stays anonymous while anyone does. */
function describeFleet({ anonymousFleet, anonymousFleetMembers: members }: OrgSettings): string {
  if (anonymousFleet === 'true') return 'On for the org.';
  if (!members) return 'Off, so ships show their owners.';
  return `Off for the org, but owners stay hidden because ${members === 1 ? '1 member has' : `${members} members have`} it on in their app.`;
}

async function changeAnonymousFleet(interaction: ChatInputCommandInteraction): Promise<void> {
  if (interaction.options.getString('switch', true) === 'off') {
    await setAnonymousFleet(false);
    await interaction.editReply(`**Anonymous fleet:** ${describeFleet(await fetchOrgSettings())}`);
    return;
  }
  if ((await fetchOrgSettings()).anonymousFleet === 'true') {
    await interaction.editReply('**Anonymous fleet** is already on for the org.');
    return;
  }
  await interaction.editReply({
    content: '**Hide who owns the org\'s ships?**\nThe org server takes the owner off every ship. `/ship` then shows no owners, and `/me` and the ship picker for operations list no ships. ' +
      'Owners come back when you turn this off, unless a member has it on in their app.',
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId('settings:anonymous-fleet:on').setLabel('Hide owners').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('settings:cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
    )],
  });
}

export async function handleSettingsButton(interaction: ButtonInteraction): Promise<void> {
  const problem = officerProblem(interaction); // they may have lost the role since
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferUpdate();
  if (interaction.customId !== 'settings:anonymous-fleet:on') {
    await interaction.editReply({ content: 'Nothing was changed.', components: [] });
    return;
  }
  await setAnonymousFleet(true);
  await interaction.editReply({ content: '**Anonymous fleet** is on. Nobody can see who owns which ship.', components: [] });
}
