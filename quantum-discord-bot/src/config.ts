import dotenv from 'dotenv';

dotenv.config();

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function readTimeZone(): string {
  const timeZone = process.env.ORG_TIMEZONE || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    throw new Error(`ORG_TIMEZONE "${timeZone}" isn't a time zone. Use a name like Europe/Amsterdam.`);
  }
  return timeZone;
}

export const config = {
  discordToken: requireEnv('DISCORD_BOT_TOKEN'),
  clientId: requireEnv('DISCORD_CLIENT_ID'),
  guildId: process.env.DISCORD_GUILD_ID || null,
  orgServerUrl: (process.env.ORG_SERVER_URL ?? 'http://localhost:3100').replace(/\/+$/, ''),
  orgServerAuthToken: requireEnv('ORG_SERVER_AUTH_TOKEN'),
  orgServerAdminToken: process.env.ORG_SERVER_ADMIN_TOKEN || null,
  officerRoleId: process.env.DISCORD_OFFICER_ROLE_ID || null,
  timeZone: readTimeZone(),
};
