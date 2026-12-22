import { Client, DiscordjsErrorCodes, Events, GatewayIntentBits, MessageFlags } from 'discord.js';
import { logger } from '../lib/logger';
import { config } from './config';
import { BAD_TOKEN_EXIT_CODE } from './exitCodes';
import { handleInteraction } from './interactions';
import { startReporting } from './posts';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, (readyClient) => {
  logger.info(`[bot] Logged in as ${readyClient.user.tag}`);
  startReporting(readyClient);
});

client.on(Events.Error, (err) => logger.error('[bot] Discord connection error', err));

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    await handleInteraction(interaction);
  } catch (err) {
    logger.error('[bot] Error handling an interaction', err);
    if (!interaction.isRepliable()) return;
    const message = { content: 'Something went wrong. Try again in a moment.', flags: MessageFlags.Ephemeral } as const;
    // A failed button must not replace the message it's on, so this is always a separate reply.
    await (interaction.deferred || interaction.replied ? interaction.followUp(message) : interaction.reply(message))
      .catch((replyErr) => logger.error('[bot] Could not report the error', replyErr));
  }
});

// The org server went away without stopping the bot, for example because its window was closed.
process.on('disconnect', () => process.exit(0));

client.login(config.discordToken).catch((err) => {
  if (err?.code === DiscordjsErrorCodes.TokenInvalid) {
    logger.error('[bot] Discord rejected the bot token');
    process.exit(BAD_TOKEN_EXIT_CODE);
  }
  logger.error('[bot] Could not connect to Discord', err);
  process.exit(1);
});
