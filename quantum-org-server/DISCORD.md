# Discord bot

Quantum Org Server has an optional Discord bot. It shows org stats, leaderboards, ships and blueprints in your Discord server, plans operations, lets officers manage members, and can post news by itself. The server runs it for you, so there is nothing else to install. Without a bot token it stays off.

---

## Setup

1. Go to the [Discord developer portal](https://discord.com/developers/applications) and choose **New Application**.
2. Open its **Bot** page, choose **Reset Token** and copy the token.
3. Sign in to the org server's dashboard with the Admin Token, open **Settings**, paste the token under **Discord bot** and choose **Connect**.
4. Open the **Add the bot to your Discord server** link that appears, and add it.
5. Back in **Settings**, pick your Discord server, an officer role if you want one, and your time zone. Save.

The bot registers its commands itself. **Turn off** stops it and keeps the settings.

### Staying online

The server starts the bot along with itself, and starts it again if it stops. The bot is a separate process, so a problem in it doesn't affect the server.

- **Docker:** the bot also comes back after a reboot, like the server.
- **Windows .exe:** the bot is online while the program is running. To have both come back after a restart, switch on [Start with Windows](README.md#option-b--windows-exe-no-docker--no-nodejs-required).

### If you already run the bot separately

Earlier versions had the bot as its own project and Docker image, `quantum-discord-bot`. That image no longer gets updates. To switch, stop it first, then follow the setup from step 3 with the same token. Don't run both, because both would answer every command.

To run the bot on another machine than the server, start the server's program there with `--bot` (`node dist/index.js --bot`) and set `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `ORG_SERVER_URL` and `ORG_SERVER_ADMIN_TOKEN`, and optionally `DISCORD_OFFICER_ROLE_ID` and `ORG_TIMEZONE`. Leave the bot off in the dashboard then.

---

## Joining through Discord

A new member uses `/link` with their in-game handle, an officer approves it, and `/token` then gives them everything to paste into the app, including their own token. `/servername` shows the server's address and these steps. They don't have to connect the app first. See [Adding members](README.md#adding-members).

---

## Commands

| Command | Description |
|---|---|
| `/stats [period]` | Org-wide activity summary (sessions logged, active members, activity breakdown). `period` is `today`, `week` (default), `month`, or `all_time`. |
| `/leaderboard [board] [period]` | Top 10 members by `sessions` (default), `payout`, `hauling`, `contract`, `mining`, `salvage` or `refining`, over the same periods as `/stats`. Buttons switch between them. |
| `/fleet` | List every ship type available across the org's hangars, with counts and SCU capacity. Has [buttons](#buttons) for each category. |
| `/ship <name>` | Who in the org owns the closest-matching ship. Shows no owners while the [fleet is anonymous](README.md#anonymous-fleet). |
| `/blueprint [name]` | Without `name`, list every unlocked blueprint and who has it, with [buttons](#buttons) for each category. With `name`, show who has unlocked the closest-matching blueprint. |
| `/op list` | Upcoming operations. |
| `/op create <title> <start> [roles] [description] [hours]` | Officers: post an operation with sign-up buttons in this channel. `start` is like `2026-12-27 20:00`, and `roles` like `Pilot:2, Gunner:4, Medic`. |
| `/op cancel <operation>` | Officers: cancel an operation. |
| `/goal list` | The org's goals and how far they are. |
| `/goal create <activity> <scu> [material] [days] [note]` | Officers: ask members to mine, refine or salvage an amount, and post its progress in this channel. See [Goals](#goals). |
| `/goal post <goal>` | Officers: post a goal in this channel, for example one set in the dashboard. An earlier message of it is deleted. |
| `/goal close <goal>` | Officers: stop a goal and take it off the list. |
| `/link <name>` | Say which Quantum Ledger member you are. An officer confirms it. |
| `/me` | Your own week, ranks and ships. Only you see it. |
| `/servername` | The org server's address, and how to connect the app to it. Only you see it. Anyone in the Discord server can use it, so it never shows a token. |
| `/token` | Get everything to paste into the app, with your own new token, which replaces the one you had. Only you see it. |
| `/members pending` | Officers: approve or reject who is waiting. |
| `/members remove <name>`, `/members restore <name>` | Officers: hide a member and stop their token, or bring them back. To erase someone's data for good, use the dashboard. |
| `/wipe clear [what] [date]` | Officers: after a game wipe, clear everyone's blueprints and in-game ships from before it. It shows what goes and asks you to confirm. See [Game wipe](README.md#game-wipe). |
| `/wipe undo` | Officers: undo the last wipe. |
| `/settings show` | Officers: the current settings, and what the org [collects from members](README.md#what-the-org-collects). Only you see them. |
| `/settings posts <post> <switch>` | Officers: switch an automatic post on in this channel, or off. |
| `/settings anonymous-fleet <switch>` | Officers: hide or show who owns the org's ships. Switching it on says what changes and asks you to confirm. Owners stay hidden while any member has it on in their own app. |
| `/panel` | Officers: post a [panel](#panel) in this channel. |
| `/help` | List all available commands and what they do. |

## Buttons

`/fleet`, `/blueprint` and `/leaderboard` answer with buttons to pick a category or board, and long lists have **Previous** and **Next**. The buttons change the message for the person who used the command. Anyone else who presses one gets their own copy, which only they see. Buttons on old messages keep working, also after a restart, and show what the org has now.

### Panel

`/panel` posts a message that stays in the channel, with buttons for the fleet, blueprints, leaderboard, upcoming operations and goals. Only the person who presses a button sees the answer, so the channel stays clean. A channel where only officers can write works well. To remove a panel, delete the message.

## Officers

`/members`, `/op create`, `/op cancel`, `/goal create`, `/goal post`, `/goal close`, `/wipe`, `/settings`, `/panel` and the **Approve** and **Reject** buttons are for officers: anyone with Discord's **Manage Server** permission, and anyone with the officer role picked in **Settings**. They only work in the Discord server picked there.

Before approving a `/link` request, check that the person really is that member. It lets them upload under that name.

## Operations

`/op create` posts a sign-up in the channel you use it in. People pick a role, switch, or leave with the buttons, and linked members can add a ship from their own hangar, unless the [fleet is anonymous](README.md#anonymous-fleet). Everyone sees the time in their own time zone. If the bot has the **Create Events** permission, the operation also appears in the server's events.

Half an hour before the start, the bot pings everyone who signed up, once, in the same channel. An operation planned less than half an hour ahead gets no reminder. If the bot is offline at that moment, the reminder comes when it is back, unless the operation has started by then.

## Goals

`/goal create` posts a message with a progress bar and who helped. The bot checks once a minute and changes the message when members log something, so there are no new messages and no pings. Goals set in the dashboard appear in `/goal list`, and in a channel once you use `/goal post` there. See [Goals](README.md#goals) for what counts.

If you delete the message, the goal goes on. Use `/goal close` to stop it.

## Automatic posts

The bot can post a weekly summary, new blueprint unlocks, and requests from people waiting for approval. Each has its own on/off switch and channel under **Settings**, or with `/settings posts` in the channel you want, and all are off to begin with. See [Discord posts](README.md#discord-posts) for when each one is sent.

The bot needs **View Channel**, **Send Messages** and **Embed Links** in those channels. The dashboard marks channels where it can't post.
