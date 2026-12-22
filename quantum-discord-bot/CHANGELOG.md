# Changelog

All notable changes to Quantum Discord Bot will be documented here.

## [2.0.0] — Unreleased

First full release. Earlier Docker images were test versions with `/stats`, `/fleet`, `/blueprint` and `/help`.

### Before you update
- Update the [Quantum Org Server](../quantum-org-server/CHANGELOG.md) to 2.0 first
- After updating the bot, [register its commands again](README.md#3-register-slash-commands), or the new ones won't appear
- To use automatic posts, set `ORG_SERVER_ADMIN_TOKEN` in the bot's `.env`. See [Automatic posts](README.md#automatic-posts)

### Added
- `/leaderboard` shows the top 10 members for sessions, payout, hauling, contracts, mining, salvage or refining
- `/ship` shows who in the org owns a ship
- Automatic posts: a weekly summary, new blueprint unlocks, and requests from people waiting for approval. Each has its own switch and channel, set in the org server's dashboard, and all are off to begin with

### Changed
- The bot, org server and desktop app now share one version number
