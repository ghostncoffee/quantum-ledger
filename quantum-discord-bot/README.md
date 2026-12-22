# Quantum Discord Bot

A small Discord bot that shows org stats, leaderboards, ships and blueprints from a self-hosted [Quantum Org Server](../quantum-org-server/), and can post news by itself. Each org runs its own copy of this bot alongside their org server — there's no shared/central bot.

See [CHANGELOG.md](CHANGELOG.md) for release notes.

---

## Commands

| Command | Description |
|---|---|
| `/stats [period]` | Org-wide activity summary (sessions logged, active members, activity breakdown). `period` is `today`, `week` (default), `month`, or `all_time`. |
| `/leaderboard [board] [period]` | Top 10 members by `sessions` (default), `payout`, `hauling`, `contract`, `mining`, `salvage` or `refining`, over the same periods as `/stats`. |
| `/fleet` | List every ship type available across the org's hangars, with counts and SCU capacity. |
| `/ship <name>` | Who in the org owns the closest-matching ship. |
| `/blueprint [name]` | Without `name`, list every unlocked blueprint and who has it. With `name`, show who has unlocked the closest-matching blueprint. |
| `/op list` | Upcoming operations. |
| `/op create <title> <start> [roles] [description] [hours]` | Officers: post an operation with sign-up buttons in this channel. `start` is like `2026-12-27 20:00`, and `roles` like `Pilot:2, Gunner:4, Medic`. |
| `/op cancel <operation>` | Officers: cancel an operation. |
| `/link <name>` | Say which Quantum Ledger member you are. An officer confirms it. |
| `/me` | Your own week, ranks and ships. Only you see it. |
| `/token` | Get your own token for the app, replacing the one you had. Only you see it. |
| `/members pending` | Officers: approve or reject who is waiting. |
| `/members remove <name>`, `/members restore <name>` | Officers: hide a member and stop their token, or bring them back. |
| `/help` | List all available commands and what they do. |

## Officers

`/members`, `/op create`, `/op cancel` and the **Approve** and **Reject** buttons are for officers: anyone with Discord's **Manage Server** permission, and anyone with the role in `DISCORD_OFFICER_ROLE_ID` if you set it. They only work in the server set as `DISCORD_GUILD_ID`, and need `ORG_SERVER_ADMIN_TOKEN`.

Before approving a `/link` request, check that the person really is that member. It lets them upload under that name.

## Operations

`/op create` posts a sign-up in the channel you use it in. People pick a role, switch, or leave with the buttons, and linked members can add a ship from their own hangar. Everyone sees the time in their own time zone. If the bot has the **Create Events** permission, the operation also appears in the server's events.

## Automatic posts

The bot can also post a weekly summary, new blueprint unlocks, and requests from people waiting for approval. Each has its own on/off switch and channel, and all are off to begin with. To use them:

1. Set `ORG_SERVER_ADMIN_TOKEN` in the bot's `.env` to the org server's `ADMIN_TOKEN`, and restart the bot.
2. Sign in to the org server's dashboard with the same token and open **Settings**. The bot's channels appear there within a minute.
3. Switch on the posts you want, pick a channel for each, and save.

The bot needs **View Channel**, **Send Messages** and **Embed Links** in those channels. The dashboard marks channels where it can't post.

---

## Setup

### 1. Create a Discord application

1. Go to the [Discord Developer Portal](https://discord.com/developers/applications) → **New Application**.
2. **Bot** tab → **Reset Token** → copy it. This is `DISCORD_BOT_TOKEN`.
3. **OAuth2 → URL Generator** → check scopes `bot` and `applications.commands`, and permissions `View Channels`, `Send Messages`, `Embed Links` + `Create Events`. Open the generated URL and invite the bot to your org's Discord server.
4. Copy the **Application ID** from the **General Information** tab. This is `DISCORD_CLIENT_ID`.
5. (Optional but recommended) Enable Developer Mode in Discord, right-click your server icon → **Copy Server ID**. This is `DISCORD_GUILD_ID` — when set, slash commands register instantly instead of taking up to an hour globally.

### 2. Configure

```bash
cp .env.example .env
```

Fill in `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID`, and `ORG_SERVER_URL` / `ORG_SERVER_AUTH_TOKEN` (the same `AUTH_TOKEN` your Quantum Org Server uses).

Optional settings:

| Setting | What it does |
|---|---|
| `ORG_SERVER_ADMIN_TOKEN` | The org server's `ADMIN_TOKEN`. Turns on [automatic posts](#automatic-posts), [operations](#operations), `/link`, `/me`, `/token` and the [officer commands](#officers), which also need `DISCORD_GUILD_ID` |
| `DISCORD_OFFICER_ROLE_ID` | A role whose members are officers too. With Developer Mode on, right-click the role → **Copy Role ID**. Register the commands again after changing it |
| `ORG_TIMEZONE` | The time zone `/op create` reads times in, such as `Europe/Amsterdam`. UTC if not set |

### 3. Register slash commands

Run this once after configuring, and again whenever commands change, such as after an update that adds some:

```bash
npm install
npm run register
```

With Docker, run `docker compose run --rm quantum-discord-bot node dist/register.js` instead.

### 4. Run

**Development:**

```bash
npm run dev
```

**Production (Docker):**

```bash
docker compose up -d --build
```

If running alongside `quantum-org-server`, put both `docker-compose.yml` files on the same Docker network and set `ORG_SERVER_URL=http://quantum-org-server:3100` so the bot reaches it directly without exposing the org server's port publicly.

---

## Tech stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 22 |
| Language | TypeScript |
| Discord | discord.js v14 |
