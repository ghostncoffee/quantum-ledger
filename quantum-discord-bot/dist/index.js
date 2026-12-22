"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const discord_js_1 = require("discord.js");
const config_1 = require("./config");
const interactions_1 = require("./interactions");
const posts_1 = require("./posts");
const logger_1 = require("./lib/logger");
const client = new discord_js_1.Client({ intents: [discord_js_1.GatewayIntentBits.Guilds] });
client.once(discord_js_1.Events.ClientReady, (readyClient) => {
    logger_1.logger.info(`Logged in as ${readyClient.user.tag}`);
    (0, posts_1.startAutomaticPosts)(readyClient);
});
client.on(discord_js_1.Events.InteractionCreate, async (interaction) => {
    try {
        await (0, interactions_1.handleInteraction)(interaction);
    }
    catch (err) {
        logger_1.logger.error('Error handling an interaction', err);
        if (!interaction.isRepliable())
            return;
        const message = { content: 'Something went wrong. Try again in a moment.', flags: discord_js_1.MessageFlags.Ephemeral };
        // A failed button must not replace the message it's on, so this is always a separate reply.
        await (interaction.deferred || interaction.replied ? interaction.followUp(message) : interaction.reply(message))
            .catch((replyErr) => logger_1.logger.error('Could not report the error', replyErr));
    }
});
client.login(config_1.config.discordToken);
