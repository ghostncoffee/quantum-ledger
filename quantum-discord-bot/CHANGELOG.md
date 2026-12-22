# Changelog

All notable changes to Quantum Discord Bot will be documented here.

## [2.0.0] — Unreleased

First full release. Earlier Docker images were test versions with `/stats`, `/fleet`, `/blueprint` and `/help`.

### Before you update
- Update the [Quantum Org Server](../quantum-org-server/CHANGELOG.md) to 2.0 first
- After updating the bot, [register its commands again](README.md#3-register-slash-commands), or the new ones won't appear
- Set `ORG_SERVER_ADMIN_TOKEN` and `DISCORD_GUILD_ID` in the bot's `.env` to use automatic posts, operations, and the member and officer commands
- Set `ORG_TIMEZONE`, such as `Europe/Amsterdam`, so `/op create` reads times the way your org does. It uses UTC otherwise
- Give the bot's role the **Create Events** permission if operations should appear in the server's events

### Added
- `/leaderboard` shows the top 10 members for sessions, payout, hauling, contracts, mining, salvage or refining
- `/ship` shows who in the org owns a ship
- `/op` plans org operations with a sign-up for each role, which ship people bring, and an entry in the server's events
- `/link` connects a Discord user to their member name, after an officer confirms it. `/token` then gives them a personal token for the app, and `/me` shows their week, ranks and ships
- `/members` lets officers approve, remove and restore members. Approval posts have **Approve** and **Reject** buttons
- Automatic posts: a weekly summary, new blueprint unlocks, and requests from people waiting for approval. Each has its own switch and channel, set in the org server's dashboard, and all are off to begin with

### Changed
- The bot, org server and desktop app now share one version number
