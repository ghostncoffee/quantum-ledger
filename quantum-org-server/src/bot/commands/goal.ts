import { AutocompleteInteraction, ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { logger } from '../../lib/logger';
import { buildGoal } from '../goals';
import { plain, truncate } from '../lib/format';
import { officerProblem } from '../lib/officer';
import { closeGoal, createGoal, fetchGoalMaterials, fetchGoals, Goal, GoalActivity, OrgServerError, saveGoalPost } from '../lib/orgClient';
import { goalsView, OLD_SERVER } from '../views';

const DAY_MS = 24 * 3_600_000;

export const data = new SlashCommandBuilder()
  .setName('goal')
  .setDescription('What the org is collecting, and how far it is')
  .addSubcommand((sub) => sub.setName('list').setDescription('Show the org\'s goals and their progress'))
  .addSubcommand((sub) =>
    sub
      .setName('create')
      .setDescription('Officers: ask for an amount of something, and post its progress in this channel')
      .addStringOption((o) =>
        o.setName('activity').setDescription('What members should do').setRequired(true).addChoices(
          { name: 'Mine', value: 'mining' }, { name: 'Refine', value: 'refining' }, { name: 'Salvage', value: 'salvage' }))
      .addNumberOption((o) =>
        o.setName('scu').setDescription('How much, in SCU').setRequired(true).setMinValue(1).setMaxValue(10_000_000))
      .addStringOption((o) =>
        o.setName('material').setDescription('Which material (default: anything counts)').setMaxLength(64).setAutocomplete(true))
      .addNumberOption((o) =>
        o.setName('days').setDescription('How long it runs (default: until you close it)').setMinValue(0.1).setMaxValue(365))
      .addStringOption((o) => o.setName('note').setDescription('What it is for').setMaxLength(200)),
  )
  .addSubcommand((sub) =>
    sub
      .setName('post')
      .setDescription('Officers: post a goal in this channel, where its progress stays up to date')
      .addStringOption((o) => o.setName('goal').setDescription('Which one').setRequired(true).setAutocomplete(true)),
  )
  .addSubcommand((sub) =>
    sub
      .setName('close')
      .setDescription('Officers: stop a goal and take it off the list')
      .addStringOption((o) => o.setName('goal').setDescription('Which one').setRequired(true).setAutocomplete(true)),
  );

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const { name, value } = interaction.options.getFocused(true);
  const typed = value.toLowerCase();
  let choices: { name: string; value: string }[];
  if (name === 'material') {
    const materials = await fetchGoalMaterials();
    const activity = interaction.options.getString('activity') as GoalActivity | null;
    const names = materials ? (activity ? materials[activity] ?? [] : [...new Set(Object.values(materials).flat())]) : [];
    choices = names.map((material) => ({ name: material, value: material }));
  } else {
    choices = (await fetchGoals() ?? []).map((goal) => ({ name: truncate(goal.title, 100), value: goal.id }));
  }
  await interaction.respond(choices.filter((c) => c.name.toLowerCase().includes(typed)).slice(0, 25));
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const subcommand = interaction.options.getSubcommand();
  if (subcommand === 'list') {
    await interaction.deferReply();
    await interaction.editReply(await goalsView());
    return;
  }

  const problem = officerProblem(interaction);
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (subcommand === 'create') return create(interaction);

  const goals = await fetchGoals();
  if (!goals) {
    await interaction.editReply(OLD_SERVER);
    return;
  }
  const wanted = interaction.options.getString('goal', true);
  const goal = goals.find((g) => g.id === wanted || g.title.toLowerCase() === wanted.toLowerCase());
  if (!goal) {
    await interaction.editReply('I can\'t find that goal. Pick one from the list.');
    return;
  }
  if (subcommand === 'close') return close(interaction, goal);
  await interaction.editReply(await post(interaction, goal)
    ? `Posted **${plain(goal.title)}**. Its progress is updated here from now on.`
    : 'I couldn\'t post in this channel. I need **View Channel**, **Send Messages** and **Embed Links** here.');
}

async function create(interaction: ChatInputCommandInteraction): Promise<void> {
  const days = interaction.options.getNumber('days');
  let refused = OLD_SERVER;
  const goal = await createGoal({
    activity: interaction.options.getString('activity', true) as GoalActivity,
    amount: interaction.options.getNumber('scu', true),
    material: interaction.options.getString('material'),
    note: interaction.options.getString('note') ?? '',
    endsAt: days ? new Date(Date.now() + days * DAY_MS).toISOString() : null,
  }).catch((err) => {
    if (!(err instanceof OrgServerError) || !err.reason) throw err;
    refused = `${err.reason}.`;
    return null;
  });
  if (!goal) {
    await interaction.editReply(refused);
    return;
  }
  await interaction.editReply(await post(interaction, goal)
    ? `Posted **${plain(goal.title)}**. What members log and sync from now on counts, and the message keeps up.`
    : `**${plain(goal.title)}** is set, but I couldn't post it in this channel. I need **View Channel**, **Send Messages** and **Embed Links** here. Then use \`/goal post\`.`);
}

/** Posts the goal in this channel. An earlier message would no longer be updated, so it goes. */
async function post(interaction: ChatInputCommandInteraction, goal: Goal): Promise<boolean> {
  let message;
  try {
    // The channel is missing if the bot can't see it.
    if (!interaction.channel?.isSendable()) return false;
    message = await interaction.channel.send({ ...buildGoal(goal), allowedMentions: { parse: [] } });
  } catch (err) {
    logger.error('[bot] Could not post a goal', err);
    return false;
  }
  await saveGoalPost(goal.id, { channelId: message.channelId, messageId: message.id });
  const old = goal.channelId ? interaction.client.channels.cache.get(goal.channelId) : null;
  if (goal.messageId && old?.isTextBased()) {
    await old.messages.delete(goal.messageId).catch((err) => logger.warn(`[bot] Could not delete the old message of a goal: ${err}`));
  }
  return true;
}

async function close(interaction: ChatInputCommandInteraction, { id }: Goal): Promise<void> {
  const goal = await closeGoal(id);
  const channel = goal.channelId ? interaction.client.channels.cache.get(goal.channelId) : null;
  if (goal.messageId && channel?.isTextBased()) {
    await channel.messages.edit(goal.messageId, buildGoal(goal)).catch((err) => logger.warn(`[bot] Could not update a closed goal: ${err}`));
  }
  await interaction.editReply(`Closed **${plain(goal.title)}**. What members log from now on no longer counts towards it.`);
}
