import { Client, Events, GatewayIntentBits, MessageFlags } from 'discord.js';
import { config } from './config';
import { handleInteraction } from './interactions';
import { startAutomaticPosts } from './posts';
import { logger } from './lib/logger';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, (readyClient) => {
  logger.info(`Logged in as ${readyClient.user.tag}`);
  startAutomaticPosts(readyClient);
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    await handleInteraction(interaction);
  } catch (err) {
    logger.error('Error handling an interaction', err);
    if (!interaction.isRepliable()) return;
    const message = { content: 'Something went wrong. Try again in a moment.', flags: MessageFlags.Ephemeral } as const;
    // A failed button must not replace the message it's on, so this is always a separate reply.
    await (interaction.deferred || interaction.replied ? interaction.followUp(message) : interaction.reply(message))
      .catch((replyErr) => logger.error('Could not report the error', replyErr));
  }
});

client.login(config.discordToken);
