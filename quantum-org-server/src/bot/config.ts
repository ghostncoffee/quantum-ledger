// The org server passes these when it starts the bot. Nothing is read from a file, so the
// same bot can also run on another machine with these set by hand.
function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

export const config = {
  discordToken: requireEnv('DISCORD_BOT_TOKEN'),
  orgServerUrl: requireEnv('ORG_SERVER_URL').replace(/\/+$/, ''),
  orgServerAdminToken: requireEnv('ORG_SERVER_ADMIN_TOKEN'),
  guildId: process.env.DISCORD_GUILD_ID || null, // empty until an admin picks one
  officerRoleId: process.env.DISCORD_OFFICER_ROLE_ID || null,
  timeZone: process.env.ORG_TIMEZONE || 'UTC',
};
