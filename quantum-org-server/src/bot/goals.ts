import { Client, DiscordAPIError, EmbedBuilder, RESTJSONErrorCodes } from 'discord.js';
import { logger } from '../lib/logger';
import { joinWithLimit, plain } from './lib/format';
import { EMBED_COLOR } from './lib/labels';
import { fetchPostedGoals, Goal, saveGoalPost } from './lib/orgClient';
import { discordTime } from './ops';

const BAR_LENGTH = 12;
const MAX_MEMBERS = 10;

const scu = (amount: number) => amount.toLocaleString('en-US', { maximumFractionDigits: 2 });

export function progressLine({ progress, amount }: Goal): string {
  const filled = Math.min(BAR_LENGTH, Math.floor((progress / amount) * BAR_LENGTH));
  return `${'▰'.repeat(filled)}${'▱'.repeat(BAR_LENGTH - filled)} **${scu(progress)} / ${scu(amount)} SCU** (${Math.floor((progress / amount) * 100)}%)`;
}

export function deadline({ endsAt, isOver }: Goal): string | null {
  if (!endsAt) return null;
  return isOver ? `Ended ${discordTime(endsAt, 'f')}` : `Until ${discordTime(endsAt, 'f')}`;
}

export function buildGoal(goal: Goal) {
  const state = goal.isReached ? '✅ Reached: ' : goal.isClosed ? '🚫 Closed: ' : goal.isOver ? '⌛ Ended: ' : '📈 ';
  const embed = new EmbedBuilder()
    .setTitle(`${state}${plain(goal.title)}`)
    .setColor(goal.isReached ? 0x4caf6e : goal.isClosed || goal.isOver ? 0x80848e : EMBED_COLOR)
    .setDescription([plain(goal.note), progressLine(goal), deadline(goal)].filter(Boolean).join('\n\n'))
    .setFooter({ text: 'Counts what members log in Quantum Ledger with org sync on' });
  if (goal.members.length) {
    const lines = goal.members.slice(0, MAX_MEMBERS).map((m) => `${plain(m.username)}: ${scu(m.amount)} SCU`);
    if (goal.members.length > MAX_MEMBERS) lines.push(`…and ${goal.members.length - MAX_MEMBERS} more`);
    embed.addFields({ name: 'Who helped', value: joinWithLimit(lines, 1024) });
  }
  return { embeds: [embed] };
}

// What each message shows, so that only a change is sent to Discord. After a restart, each is sent once.
const shown = new Map<string, string>();

const isGone = (err: unknown) => err instanceof DiscordAPIError
  && (err.code === RESTJSONErrorCodes.UnknownMessage || err.code === RESTJSONErrorCodes.UnknownChannel);

/** Brings the message of every posted goal up to date. */
export async function updateGoalPosts(client: Client): Promise<void> {
  for (const goal of await fetchPostedGoals() ?? []) {
    const post = buildGoal(goal);
    const content = `${goal.messageId} ${JSON.stringify(post)}`;
    if (shown.get(goal.id) === content) continue;
    try {
      const channel = client.channels.cache.get(goal.channelId!);
      if (!channel?.isTextBased()) continue; // the bot may get to see it again later
      await channel.messages.edit(goal.messageId!, post);
    } catch (err) {
      if (!isGone(err)) {
        logger.warn(`[bot] Could not update the message of a goal: ${err}`);
        continue;
      }
      await saveGoalPost(goal.id, null); // someone deleted the message
    }
    shown.set(goal.id, content);
  }
}
