import { Interaction } from 'discord.js';
import { config } from '../config';

export const NOT_LINKED = 'Use `/link` with your Quantum Ledger handle first. An officer then confirms it.';

/** Why personal commands can't be used here, or null if they can. */
export function memberProblem(interaction: Interaction): string | null {
  if (!config.orgServerAdminToken) return 'This needs `ORG_SERVER_ADMIN_TOKEN` in the bot\'s `.env`.';
  if (config.guildId && interaction.guildId !== config.guildId) return 'This only works in the org\'s own Discord server.';
  return null;
}
