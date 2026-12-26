import { Client, EmbedBuilder, Events, OAuth2Scopes, PermissionFlagsBits } from 'discord.js';
import { config } from './config';
import { AutomaticPost, BotChannel, BotReport, confirmPosted, pollPosts } from './lib/orgClient';
import { capitalize, formatAmount, joinWithLimit, plain, truncate } from './lib/format';
import { EMBED_COLOR, TYPE_EMOJI } from './lib/labels';
import { logger } from '../lib/logger';
import { isPostChannel, POST_PERMISSIONS } from './lib/postChannel';
import { updateGoalPosts } from './goals';
import { buildReminder } from './ops';
import { registerCommands } from './register';
import { buildRequests } from './requests';

const POLL_MS = 60_000;
const MAX_DESCRIPTION_LENGTH = 4096;

const LEADER_LABELS: Record<string, string> = {
  sessions: 'Most sessions',
  payout: 'Highest payout',
  mining: 'Top miner',
  salvage: 'Top salvager',
  refining: 'Top refiner',
};

/** Tells the org server every minute where the bot is, and collects the automatic posts set up in its dashboard. */
export function startReporting(client: Client<true>): void {
  const unconfirmed = new Set<number>(); // sent to Discord, but the org server doesn't know yet
  let lastProblem = '';
  let timer: NodeJS.Timeout | undefined;
  let checking = false;
  let registered = false;
  let problem: string | null = null;

  const check = async () => {
    if (checking) return;
    checking = true;
    clearTimeout(timer);
    try {
      if (!registered && config.guildId && client.guilds.cache.has(config.guildId)) {
        problem = await registerCommands(client, config.guildId);
        registered = problem === null;
      }
      if (unconfirmed.size) await confirm([...unconfirmed].slice(0, 100));
      const problems: string[] = [];
      for (const post of await pollPosts(describeBot(client, problem))) {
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
      await updateGoalPosts(client);
      report(problems.join('; '));
    } catch (err) {
      report(`Could not check for automatic posts: ${err}`);
    } finally {
      checking = false;
      timer = setTimeout(check, POLL_MS);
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
  // So the dashboard shows a new server right after someone opens the invite link
  client.on(Events.GuildCreate, check);
  client.on(Events.GuildDelete, (guild) => {
    if (guild.id === config.guildId) registered = false; // Discord forgets the commands
    void check();
  });
}

const describeBot = (client: Client<true>, problem: string | null): BotReport => ({
  problem,
  inviteUrl: client.generateInvite({
    scopes: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands],
    permissions: [...POST_PERMISSIONS, PermissionFlagsBits.CreateEvents],
  }),
  guilds: client.guilds.cache.map((guild) => ({
    id: guild.id,
    name: guild.name,
    roles: guild.roles.cache
      .filter((role) => role.id !== guild.id && !role.managed) // not @everyone or other bots
      .sort((a, b) => b.position - a.position)
      .map(({ id, name }) => ({ id, name })),
  })),
  channels: listChannels(client),
});

function listChannels(client: Client<true>): BotChannel[] {
  const guild = config.guildId ? client.guilds.cache.get(config.guildId) : undefined;
  if (!guild) return [];
  return [...guild.channels.cache.values()]
    .filter(isPostChannel)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((channel) => ({
      id: channel.id,
      name: channel.name,
      canPost: channel.permissionsFor(client.user)?.has(POST_PERMISSIONS) ?? false,
    }));
}

async function send(client: Client<true>, post: AutomaticPost): Promise<void> {
  const channel = client.channels.cache.get(post.channelId);
  if (!channel?.isSendable()) throw new Error('the channel is gone or the bot cannot see it');
  if (post.category === 'reminders') {
    for (const message of buildReminder(post.items[0])) await channel.send(message);
    return;
  }
  // Names come from members' apps, so never let one ping anybody.
  const content = post.category === 'approvals' ? buildRequests(post.items) : { embeds: [buildEmbed(post)] };
  await channel.send({ ...content, allowedMentions: { parse: [] } });
}

function buildEmbed(post: Exclude<AutomaticPost, { category: 'approvals' | 'reminders' }>): EmbedBuilder {
  const embed = new EmbedBuilder().setColor(EMBED_COLOR).setFooter({ text: 'Quantum Org Server' }).setTimestamp();

  switch (post.category) {
    case 'blueprints': {
      const lines = post.items.map(
        ({ username, blueprints }) =>
          truncate(`**${plain(username)}** unlocked ${plain(blueprints.join(', '))}`, 1000),
      );
      return embed.setTitle('📘 New blueprints').setDescription(joinWithLimit(lines, MAX_DESCRIPTION_LENGTH));
    }
    case 'summary': {
      const week = post.items[0];
      embed.setTitle('📊 Weekly Summary');
      if (!week.sessionCount && !week.blueprintCount) {
        return embed.setDescription('Nothing was logged in the last 7 days.');
      }
      if (week.sharing?.activity !== false) {
        embed.addFields(
          { name: 'Sessions logged', value: String(week.sessionCount), inline: true },
          { name: 'Active members', value: `${week.activeMembers} / ${week.memberCount}`, inline: true },
        );
      }
      if (week.sharing?.blueprints !== false) embed.addFields({ name: 'New blueprints', value: String(week.blueprintCount), inline: true });
      if (week.sessionsByType.length) {
        embed.addFields({
          name: 'Activity',
          value: joinWithLimit(
            week.sessionsByType.map((t) => `${TYPE_EMOJI[t.session_type] ?? '•'} ${plain(capitalize(t.session_type))} — ${t.count}`),
            1024,
          ),
        });
      }
      if (week.leaders.length) {
        embed.addFields({
          name: 'Top members',
          value: week.leaders
            .map((l) => `${LEADER_LABELS[l.metric] ?? l.metric}: **${plain(l.username)}** (${formatAmount(l.value, l.unit)})`)
            .join('\n'),
        });
      }
      return embed;
    }
  }
}
