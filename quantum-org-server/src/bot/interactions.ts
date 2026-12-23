import { Interaction } from 'discord.js';
import { commands } from './commands';
import { handleSettingsButton } from './commands/settings';
import { handleWipeButton } from './commands/wipe';
import { handleOpButton, handleShipPick } from './ops';
import { handleRequestButton } from './requests';
import { handleViewButton } from './views';

const commandMap = new Map(commands.map((command) => [command.data.name, command]));

export async function handleInteraction(interaction: Interaction): Promise<void> {
  if (interaction.isChatInputCommand()) {
    await commandMap.get(interaction.commandName)?.execute(interaction);
  } else if (interaction.isAutocomplete()) {
    await commandMap.get(interaction.commandName)?.autocomplete?.(interaction);
  } else if (interaction.isButton()) {
    if (interaction.customId.startsWith('request:')) await handleRequestButton(interaction);
    if (interaction.customId.startsWith('op:')) await handleOpButton(interaction);
    if (interaction.customId.startsWith('wipe:')) await handleWipeButton(interaction);
    if (interaction.customId.startsWith('view:')) await handleViewButton(interaction);
    if (interaction.customId.startsWith('settings:')) await handleSettingsButton(interaction);
  } else if (interaction.isStringSelectMenu() && interaction.customId.startsWith('op:pick:')) {
    await handleShipPick(interaction);
  }
}
