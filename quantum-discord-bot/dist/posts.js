"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.startAutomaticPosts = startAutomaticPosts;
const discord_js_1 = require("discord.js");
const config_1 = require("./config");
const orgClient_1 = require("./lib/orgClient");
const format_1 = require("./lib/format");
const labels_1 = require("./lib/labels");
const logger_1 = require("./lib/logger");
const requests_1 = require("./requests");
const POLL_MS = 60_000;
const MAX_DESCRIPTION_LENGTH = 4096;
const NEEDED = [discord_js_1.PermissionFlagsBits.ViewChannel, discord_js_1.PermissionFlagsBits.SendMessages, discord_js_1.PermissionFlagsBits.EmbedLinks];
const LEADER_LABELS = {
    sessions: 'Most sessions',
    payout: 'Highest payout',
    mining: 'Top miner',
    salvage: 'Top salvager',
    refining: 'Top refiner',
};
/** Checks the org server every minute for automatic posts, which officers set up in its dashboard. */
function startAutomaticPosts(client) {
    if (!config_1.config.orgServerAdminToken) {
        logger_1.logger.info('Automatic posts are off. Set ORG_SERVER_ADMIN_TOKEN to use them.');
        return;
    }
    const unconfirmed = new Set(); // sent to Discord, but the org server doesn't know yet
    let lastProblem = '';
    const check = async () => {
        try {
            if (unconfirmed.size)
                await confirm([...unconfirmed].slice(0, 100));
            const problems = [];
            for (const post of await (0, orgClient_1.pollPosts)(listChannels(client))) {
                if (post.ids.some((id) => unconfirmed.has(id)))
                    continue;
                try {
                    await send(client, post);
                }
                catch (err) {
                    problems.push(`Could not post ${post.category} in channel ${post.channelId}: ${err}`);
                    continue;
                }
                post.ids.forEach((id) => unconfirmed.add(id));
                await confirm(post.ids);
            }
            report(problems.join('; '));
        }
        catch (err) {
            report(`Could not check for automatic posts: ${err}`);
        }
        finally {
            setTimeout(check, POLL_MS);
        }
    };
    const confirm = async (ids) => {
        await (0, orgClient_1.confirmPosted)(ids);
        ids.forEach((id) => unconfirmed.delete(id));
    };
    // The same problem usually repeats every minute, so it's logged once.
    const report = (problem) => {
        if (problem && problem !== lastProblem)
            logger_1.logger.error(problem);
        lastProblem = problem;
    };
    void check();
}
function listChannels(client) {
    const guilds = [...client.guilds.cache.values()].filter((guild) => !config_1.config.guildId || guild.id === config_1.config.guildId);
    return guilds.flatMap((guild) => [...guild.channels.cache.values()]
        .filter((channel) => channel.type === discord_js_1.ChannelType.GuildText || channel.type === discord_js_1.ChannelType.GuildAnnouncement)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((channel) => ({
        id: channel.id,
        name: guilds.length > 1 ? `${channel.name} (${guild.name})` : channel.name,
        canPost: channel.permissionsFor(client.user)?.has(NEEDED) ?? false,
    })));
}
async function send(client, post) {
    const channel = client.channels.cache.get(post.channelId);
    if (!channel?.isSendable())
        throw new Error('the channel is gone or the bot cannot see it');
    // Names come from members' apps, so never let one ping anybody.
    const content = post.category === 'approvals' ? (0, requests_1.buildRequests)(post.items) : { embeds: [buildEmbed(post)] };
    await channel.send({ ...content, allowedMentions: { parse: [] } });
}
function buildEmbed(post) {
    const embed = new discord_js_1.EmbedBuilder().setColor(labels_1.EMBED_COLOR).setFooter({ text: 'Quantum Org Server' }).setTimestamp();
    switch (post.category) {
        case 'blueprints': {
            const lines = post.items.map(({ username, blueprints }) => (0, format_1.truncate)(`**${(0, discord_js_1.escapeMarkdown)(username)}** unlocked ${(0, discord_js_1.escapeMarkdown)(blueprints.join(', '))}`, 1000));
            return embed.setTitle('📘 New blueprints').setDescription((0, format_1.joinWithLimit)(lines, MAX_DESCRIPTION_LENGTH));
        }
        case 'summary': {
            const week = post.items[0];
            embed.setTitle('📊 Weekly Summary');
            if (!week.sessionCount && !week.blueprintCount) {
                return embed.setDescription('Nothing was logged in the last 7 days.');
            }
            embed.addFields({ name: 'Sessions logged', value: String(week.sessionCount), inline: true }, { name: 'Active members', value: `${week.activeMembers} / ${week.memberCount}`, inline: true }, { name: 'New blueprints', value: String(week.blueprintCount), inline: true });
            if (week.sessionsByType.length) {
                embed.addFields({
                    name: 'Activity',
                    value: (0, format_1.joinWithLimit)(week.sessionsByType.map((t) => `${labels_1.TYPE_EMOJI[t.session_type] ?? '•'} ${(0, format_1.capitalize)(t.session_type)} — ${t.count}`), 1024),
                });
            }
            if (week.leaders.length) {
                embed.addFields({
                    name: 'Top members',
                    value: week.leaders
                        .map((l) => `${LEADER_LABELS[l.metric] ?? l.metric}: **${(0, discord_js_1.escapeMarkdown)(l.username)}** (${(0, format_1.formatAmount)(l.value, l.unit)})`)
                        .join('\n'),
                });
            }
            return embed;
        }
    }
}
