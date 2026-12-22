"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleInteraction = handleInteraction;
const commands_1 = require("./commands");
const ops_1 = require("./ops");
const requests_1 = require("./requests");
const commandMap = new Map(commands_1.commands.map((command) => [command.data.name, command]));
async function handleInteraction(interaction) {
    if (interaction.isChatInputCommand()) {
        await commandMap.get(interaction.commandName)?.execute(interaction);
    }
    else if (interaction.isAutocomplete()) {
        await commandMap.get(interaction.commandName)?.autocomplete?.(interaction);
    }
    else if (interaction.isButton()) {
        if (interaction.customId.startsWith('request:'))
            await (0, requests_1.handleRequestButton)(interaction);
        if (interaction.customId.startsWith('op:'))
            await (0, ops_1.handleOpButton)(interaction);
    }
    else if (interaction.isStringSelectMenu() && interaction.customId.startsWith('op:pick:')) {
        await (0, ops_1.handleShipPick)(interaction);
    }
}
