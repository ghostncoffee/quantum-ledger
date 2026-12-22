import { Client } from 'discord.js';
import { logger } from '../lib/logger';
import { commands } from './commands';

/** Tells Discord which commands exist. Returns what went wrong, or null. */
export async function registerCommands(client: Client<true>, guildId: string): Promise<string | null> {
  try {
    await client.application.commands.set(commands.map((command) => command.data.toJSON()), guildId);

    // Earlier versions could register for every server at once. Those would now show up twice.
    const names = new Set(commands.map((command) => command.data.name));
    for (const old of (await client.application.commands.fetch()).values()) {
      if (names.has(old.name)) await client.application.commands.delete(old.id);
    }
    return null;
  } catch (err) {
    logger.error('[bot] Could not register the commands', err);
    return 'Discord refused the bot\'s commands. Open the invite link again and add the bot to your server once more.';
  }
}
