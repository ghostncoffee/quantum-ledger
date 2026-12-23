import { Channel, ChannelType, NewsChannel, PermissionFlagsBits, TextChannel } from 'discord.js';

/** What the bot needs in a channel to post there. */
export const POST_PERMISSIONS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];

/** Automatic posts go to ordinary text channels, so not to threads or voice channels. */
export const isPostChannel = (channel: Pick<Channel, 'type'>): channel is TextChannel | NewsChannel =>
  channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement;
