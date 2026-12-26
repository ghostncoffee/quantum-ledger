import {
  ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, EmbedBuilder, InteractionEditReplyOptions, MessageFlags,
} from 'discord.js';
import type { BlueprintCategory } from '../lib/catalogue';
import type { ShipType } from '../lib/ships';
import { deadline, progressLine } from './goals';
import { capitalize, formatAmount, joinWithLimit, plain, truncate } from './lib/format';
import { BOARDS, EMBED_COLOR, PERIOD_LABELS, TYPE_EMOJI } from './lib/labels';
import { memberProblem } from './lib/member';
import { fetchBlueprints, fetchFleet, fetchGoals, fetchLeaderboard, fetchOps, StatsPeriod, whyEmpty } from './lib/orgClient';
import { discordTime } from './ops';

// Messages that people browse with buttons. Each button's id says what to show, like
// "view:fleet:mining:2", so the bot remembers nothing and old messages work after a restart.
// The last part is only there because Discord wants every id in a message to be different.

const PER_PAGE = 15;
const NAMES_PER_BLUEPRINT = 5;
const BUTTONS_PER_ROW = 5;
const MAX_DESCRIPTION_LENGTH = 4096;
const ALL = 'all';
const MEDALS = ['🥇', '🥈', '🥉'];

const SHIP_EMOJI: Record<ShipType, string> = {
  combat: '💥',
  trading: '📦',
  mining: '⛏️',
  salvage: '♻️',
  medical: '🩺',
  support: '⛽',
  racing: '🏁',
  multi: '🚀',
  other: '🔧',
};

const BLUEPRINT_EMOJI: Record<BlueprintCategory, string> = {
  armour: '🛡️',
  weapon: '🔫',
  attachment: '🔭',
  ship_weapon: '💥',
  ship_component: '⚙️',
  ship_tool: '🛠️',
  other: '📦',
};

type View = Required<Pick<InteractionEditReplyOptions, 'embeds' | 'components'>>;

const categoryLabel = (category: string) => capitalize(category.replace(/_/g, ' '));

const button = (id: string, label: string, emoji: string | undefined, selected = false) => {
  const built = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(selected ? ButtonStyle.Primary : ButtonStyle.Secondary);
  return emoji ? built.setEmoji(emoji) : built;
};

function inRows(buttons: ButtonBuilder[]): ActionRowBuilder<ButtonBuilder>[] {
  const rows = [];
  for (let i = 0; i < buttons.length; i += BUTTONS_PER_ROW) {
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(i, i + BUTTONS_PER_ROW)));
  }
  return rows;
}

interface List<T> {
  view: string;
  title: string;
  empty: string;
  emoji: Record<string, string>; // its keys are the categories, in the order of the buttons
  items: T[];
  categoryOf: (item: T) => string;
  line: (item: T, emoji: string) => string;
  count: (items: T[]) => string;
}

/** One page of a list, with a button for each category that has something in it. */
function buildList<T>(list: List<T>, wanted: string, wantedPage: number): View {
  // An app can send a type that isn't one of ours.
  const categoryOf = (item: T) => (Object.hasOwn(list.emoji, list.categoryOf(item)) ? list.categoryOf(item) : 'other');
  const category = Object.hasOwn(list.emoji, wanted) ? wanted : ALL;
  const items = category === ALL ? list.items : list.items.filter((item) => categoryOf(item) === category);

  // The list may have become shorter since the button was made.
  const pages = Math.max(1, Math.ceil(items.length / PER_PAGE));
  const page = Math.min(Math.max(0, Math.trunc(wantedPage) || 0), pages - 1);
  const lines = items.slice(page * PER_PAGE, (page + 1) * PER_PAGE).map((item) => list.line(item, list.emoji[categoryOf(item)]));

  const embed = new EmbedBuilder()
    .setTitle(category === ALL ? list.title : `${list.title} — ${categoryLabel(category)}`)
    .setColor(EMBED_COLOR)
    .setDescription(joinWithLimit(lines, MAX_DESCRIPTION_LENGTH) || (list.items.length ? 'Nothing in this category.' : list.empty))
    .setFooter({ text: pages > 1 ? `${list.count(items)} • Page ${page + 1} of ${pages}` : list.count(items) })
    .setTimestamp();

  const present = new Set(list.items.map(categoryOf));
  const components = inRows([
    button(`view:${list.view}:${ALL}:0:category`, 'All', undefined, category === ALL),
    ...Object.keys(list.emoji)
      .filter((c) => present.has(c) || c === category)
      .map((c) => button(`view:${list.view}:${c}:0:category`, categoryLabel(c), list.emoji[c], c === category)),
  ]);
  if (pages > 1) {
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      button(`view:${list.view}:${category}:${page - 1}:previous`, 'Previous', '◀️').setDisabled(page === 0),
      button(`view:${list.view}:${category}:${page + 1}:next`, 'Next', '▶️').setDisabled(page === pages - 1),
    ));
  }
  return { embeds: [embed], components };
}

const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** Never names owners, so it's the same whether or not the fleet is anonymous. */
export async function fleetView(category = ALL, page = 0): Promise<View> {
  const ships = await fetchFleet();
  return buildList({
    view: 'fleet',
    title: '🚀 Org Fleet',
    empty: ships.length ? '' : await whyEmpty('ships', 'No ships registered yet.'),
    emoji: SHIP_EMOJI,
    items: ships,
    categoryOf: (ship) => ship.type,
    line: (ship, emoji) => `${emoji} **${ship.count}×** ${plain(ship.name)}${ship.scu_capacity > 0 ? ` (${ship.scu_capacity} SCU)` : ''}`,
    count: (ships) => `${counted(ships.reduce((sum, ship) => sum + ship.count, 0), 'ship')}, ${counted(ships.length, 'model')}`,
  }, category, page);
}

export async function blueprintsView(category = ALL, page = 0): Promise<View> {
  const blueprints = await fetchBlueprints();
  return buildList({
    view: 'blueprints',
    title: '📘 Org Blueprints',
    empty: blueprints.length ? '' : await whyEmpty('blueprints', 'No blueprints discovered yet.'),
    emoji: BLUEPRINT_EMOJI,
    items: blueprints,
    categoryOf: (blueprint) => blueprint.category,
    line: ({ product_name, members }, emoji) => {
      const more = members.length - NAMES_PER_BLUEPRINT;
      const names = plain(members.slice(0, NAMES_PER_BLUEPRINT).join(', '));
      return `${emoji} **${plain(truncate(product_name, 100))}** — ${names}${more > 0 ? ` and ${more} more` : ''}`;
    },
    count: (blueprints) => `${blueprints.length} unlocked`,
  }, category, page);
}

export async function leaderboardView(wantedBoard = 'sessions', wantedPeriod = 'week'): Promise<View> {
  const board = Object.hasOwn(BOARDS, wantedBoard) ? wantedBoard : 'sessions';
  const period = (Object.hasOwn(PERIOD_LABELS, wantedPeriod) ? wantedPeriod : 'week') as StatsPeriod;
  const { unit, entries } = await fetchLeaderboard(board, period);
  const lines = entries
    .filter((entry) => entry.value > 0)
    .map((entry, i) => `${MEDALS[i] ?? `**${i + 1}.**`} ${plain(entry.username)} — ${formatAmount(entry.value, unit)}`);

  const embed = new EmbedBuilder()
    .setTitle(`🏆 ${BOARDS[board]} Leaderboard — ${PERIOD_LABELS[period]}`)
    .setColor(EMBED_COLOR)
    .setDescription(lines.join('\n') || await whyEmpty('activity', 'Nothing logged for this period yet.'))
    .setFooter({ text: 'Quantum Org Server' })
    .setTimestamp();
  const emoji: Record<string, string> = { ...TYPE_EMOJI, sessions: '📊', payout: '💰' };
  return {
    embeds: [embed],
    components: [
      ...inRows(Object.entries(BOARDS).map(([b, label]) => button(`view:leaderboard:${b}:${period}:board`, label, emoji[b], b === board))),
      ...inRows(Object.entries(PERIOD_LABELS).map(([p, label]) => button(`view:leaderboard:${board}:${p}:period`, label, undefined, p === period))),
    ],
  };
}

export async function operationsView(guildId: string | null): Promise<View> {
  const lines = (await fetchOps()).map((op) => {
    const link = op.messageId ? `[${plain(op.title)}](https://discord.com/channels/${guildId}/${op.channelId}/${op.messageId})` : plain(op.title);
    return `**${link}** — ${discordTime(op.startsAt, 'f')}, ${op.signups.length} signed up`;
  });
  const embed = new EmbedBuilder()
    .setTitle('🎯 Upcoming Operations')
    .setColor(EMBED_COLOR)
    .setDescription(joinWithLimit(lines, MAX_DESCRIPTION_LENGTH) || 'Nothing planned.');
  return { embeds: [embed], components: [] };
}

export const OLD_SERVER = 'Goals need version 2.3 of the org server.';

export async function goalsView(): Promise<View> {
  const goals = await fetchGoals();
  const lines = (goals ?? []).map((goal) =>
    [`**${plain(goal.title)}**${goal.isReached ? ' ✅' : ''}`, progressLine(goal), deadline(goal)].filter(Boolean).join('\n') + '\n');
  const embed = new EmbedBuilder()
    .setTitle('📈 Org Goals')
    .setColor(EMBED_COLOR)
    .setDescription(joinWithLimit(lines, MAX_DESCRIPTION_LENGTH) || (goals ? await whyEmpty('activity', 'No goals right now.') : OLD_SERVER));
  return { embeds: [embed], components: [] };
}

/** A message that stays in a channel. Its buttons open the views above, for whoever clicks. */
export function buildPanel(orgName: string): View {
  const embed = new EmbedBuilder()
    .setTitle(`🛰️ ${truncate(orgName, 200)}`)
    .setColor(EMBED_COLOR)
    .setDescription(
      '🚀 **Fleet** — the ships the org has\n' +
      '📘 **Blueprints** — what is unlocked, and by whom\n' +
      '🏆 **Leaderboard** — the top 10 for each activity\n' +
      '🎯 **Operations** — what is planned, and where to sign up\n' +
      '📈 **Goals** — what the org is collecting, and how far it is\n\n' +
      'Press a button below. Only you will see the answer.',
    );
  return {
    embeds: [embed],
    components: inRows([
      button(`view:fleet:${ALL}:0`, 'Fleet', '🚀'),
      button(`view:blueprints:${ALL}:0`, 'Blueprints', '📘'),
      button('view:leaderboard:sessions:week', 'Leaderboard', '🏆'),
      button('view:operations', 'Operations', '🎯'),
      button('view:goals', 'Goals', '📈'),
    ]),
  };
}

export async function handleViewButton(interaction: ButtonInteraction): Promise<void> {
  const problem = memberProblem(interaction);
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }

  // The message changes only for the person who asked for it. Anyone else gets their own copy,
  // so people don't turn each other's pages. Nobody asked for a panel, so it always stays as it is.
  const { message, user } = interaction;
  if (message.flags.has(MessageFlags.Ephemeral) || message.interactionMetadata?.user.id === user.id) await interaction.deferUpdate();
  else await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const [, view, first, second] = interaction.customId.split(':');
  switch (view) {
    case 'fleet': await interaction.editReply(await fleetView(first, Number(second))); break;
    case 'blueprints': await interaction.editReply(await blueprintsView(first, Number(second))); break;
    case 'leaderboard': await interaction.editReply(await leaderboardView(first, second)); break;
    case 'operations': await interaction.editReply(await operationsView(interaction.guildId)); break;
    case 'goals': await interaction.editReply(await goalsView()); break;
  }
}
