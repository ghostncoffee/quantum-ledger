import { Interaction, PermissionFlagsBits } from 'discord.js';
import { config } from '../config';

/** Why this person can't use officer commands, or null if they can. */
export function officerProblem(interaction: Interaction): string | null {
  // Someone could invite the bot to a server of their own, where they have every permission.
  if (!config.guildId || interaction.guildId !== config.guildId || !interaction.member) {
    return 'This only works in the org\'s own Discord server.';
  }

  const { roles } = interaction.member;
  const roleIds = Array.isArray(roles) ? roles : [...roles.cache.keys()];
  const isOfficer =
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ||
    (config.officerRoleId !== null && roleIds.includes(config.officerRoleId));
  return isOfficer ? null : 'Only officers can do this.';
}
