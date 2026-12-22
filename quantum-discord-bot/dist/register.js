"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const discord_js_1 = require("discord.js");
const config_1 = require("./config");
const commands_1 = require("./commands");
const logger_1 = require("./lib/logger");
async function main() {
    const rest = new discord_js_1.REST().setToken(config_1.config.discordToken);
    const body = commands_1.commands.map((command) => command.data.toJSON());
    const route = config_1.config.guildId
        ? discord_js_1.Routes.applicationGuildCommands(config_1.config.clientId, config_1.config.guildId)
        : discord_js_1.Routes.applicationCommands(config_1.config.clientId);
    await rest.put(route, { body });
    logger_1.logger.info(config_1.config.guildId
        ? `Registered ${body.length} command(s) for guild ${config_1.config.guildId}`
        : `Registered ${body.length} global command(s) — may take up to an hour to appear`);
}
main().catch((err) => {
    logger_1.logger.error('Failed to register commands', err);
    process.exit(1);
});
