import { ChannelType, Client, EmbedBuilder, PermissionFlagsBits, escapeMarkdown } from 'discord.js';
import { config } from './config';
import { AutomaticPost, BotChannel, confirmPosted, pollPosts } from './lib/orgClient';
import { capitalize, formatAmount, joinWithLimit, truncate } from './lib/format';
import { EMBED_COLOR, TYPE_EMOJI } from './lib/labels';
import { logger } from './lib/logger';

const POLL_MS = 60_000;
const MAX_DESCRIPTION_LENGTH = 4096;
const NEEDED = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];

const LEADER_LABELS: Record<string, string> = {
  sessions: 'Most sessions',
  payout: 'Highest payout',
  mining: 'Top miner',
  salvage: 'Top salvager',
  refining: 'Top refiner',
};

/** Checks the org server every minute for automatic posts, which officers set up in its dashboard. */
export function startAutomaticPosts(client: Client<true>): void {
  if (!config.orgServerAdminToken) {
    logger.info('Automatic posts are off. Set ORG_SERVER_ADMIN_TOKEN to use them.');
    return;
  }

  const unconfirmed = new Set<number>(); // sent to Discord, but the org server doesn't know yet
  let lastProblem = '';

  const check = async () => {
    try {
      if (unconfirmed.size) await confirm([...unconfirmed].slice(0, 100));
      const problems: string[] = [];
      for (const post of await pollPosts(listChannels(client))) {
        if (post.ids.some((id) => unconfirmed.has(id))) continue;
        try {
          await send(client, post);
        } catch (err) {
          problems.push(`Could not post ${post.category} in channel ${post.channelId}: ${err}`);
          continue;
        }
        post.ids.forEach((id) => unconfirmed.add(id));
        await confirm(post.ids);
      }
      report(problems.join('; '));
    } catch (err) {
      report(`Could not check for automatic posts: ${err}`);
    } finally {
      setTimeout(check, POLL_MS);
    }
  };

  const confirm = async (ids: number[]) => {
    await confirmPosted(ids);
    ids.forEach((id) => unconfirmed.delete(id));
  };

  // The same problem usually repeats every minute, so it's logged once.
  const report = (problem: string) => {
    if (problem && problem !== lastProblem) logger.error(problem);
    lastProblem = problem;
  };

  void check();
}

function listChannels(client: Client<true>): BotChannel[] {
  const guilds = [...client.guilds.cache.values()].filter((guild) => !config.guildId || guild.id === config.guildId);
  return guilds.flatMap((guild) =>
    [...guild.channels.cache.values()]
      .filter((channel) => channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((channel) => ({
        id: channel.id,
        name: guilds.length > 1 ? `${channel.name} (${guild.name})` : channel.name,
        canPost: channel.permissionsFor(client.user)?.has(NEEDED) ?? false,
      })),
  );
}

async function send(client: Client<true>, post: AutomaticPost): Promise<void> {
  const channel = client.channels.cache.get(post.channelId);
  if (!channel?.isSendable()) throw new Error('the channel is gone or the bot cannot see it');
  // Names come from members' apps, so never let one ping anybody.
  await channel.send({ embeds: [buildEmbed(post)], allowedMentions: { parse: [] } });
}

export function buildEmbed(post: AutomaticPost): EmbedBuilder {
  const embed = new EmbedBuilder().setColor(EMBED_COLOR).setFooter({ text: 'Quantum Org Server' }).setTimestamp();

  switch (post.category) {
    case 'blueprints': {
      const lines = post.items.map(
        ({ username, blueprints }) =>
          truncate(`**${escapeMarkdown(username)}** unlocked ${escapeMarkdown(blueprints.join(', '))}`, 1000),
      );
      return embed.setTitle('📘 New blueprints').setDescription(joinWithLimit(lines, MAX_DESCRIPTION_LENGTH));
    }
    case 'approvals': {
      const names = post.items.map(({ username }) => `• ${escapeMarkdown(username)}`);
      return embed
        .setTitle(names.length === 1 ? '👋 Someone is waiting for approval' : `👋 ${names.length} people are waiting for approval`)
        .setDescription(joinWithLimit(names, 3500) + "\n\nApprove or reject them in the dashboard's Members tab.");
    }
    case 'summary': {
      const week = post.items[0];
      embed.setTitle('📊 Weekly Summary');
      if (!week.sessionCount && !week.blueprintCount) {
        return embed.setDescription('Nothing was logged in the last 7 days.');
      }
      embed.addFields(
        { name: 'Sessions logged', value: String(week.sessionCount), inline: true },
        { name: 'Active members', value: `${week.activeMembers} / ${week.memberCount}`, inline: true },
        { name: 'New blueprints', value: String(week.blueprintCount), inline: true },
      );
      if (week.sessionsByType.length) {
        embed.addFields({
          name: 'Activity',
          value: joinWithLimit(
            week.sessionsByType.map((t) => `${TYPE_EMOJI[t.session_type] ?? '•'} ${capitalize(t.session_type)} — ${t.count}`),
            1024,
          ),
        });
      }
      if (week.leaders.length) {
        embed.addFields({
          name: 'Top members',
          value: week.leaders
            .map((l) => `${LEADER_LABELS[l.metric] ?? l.metric}: **${escapeMarkdown(l.username)}** (${formatAmount(l.value, l.unit)})`)
            .join('\n'),
        });
      }
      return embed;
    }
  }
}
