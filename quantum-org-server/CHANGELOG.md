# Changelog

All notable changes to Quantum Org Server will be documented here.

## [2.0.0] — Unreleased

Includes everything planned for 1.2.0, which was only available as a pre-release download.

### Before you update
- **Docker: save your Server ID and Auth Token first.** Earlier versions kept the generated values inside the container, so replacing it disconnects every member. Follow the steps under [Updating](README.md#option-a--docker-recommended-for-vps--linux)
- **Officers need the new Admin Token** to approve members or change settings. After the first start, find `ADMIN_TOKEN` in the data folder's `.env` and sign in to the dashboard with it. Members don't need to change anything
- **Discord bot:** update it too, then [follow its own steps](../quantum-discord-bot/CHANGELOG.md)

### Added
- `payout` leaderboard, which the README listed but the server rejected
- Leaderboard responses include the `unit` of their values
- **Admin token:** approving members and changing settings needs the new `ADMIN_TOKEN`, generated on first start and saved in the data folder's `.env`. The shared token still syncs apps and opens the dashboard, view only
- **Discord posts:** weekly summaries, blueprint unlocks and approval requests, each with its own switch and channel under **Settings**. Needs the updated [Quantum Discord Bot](../quantum-discord-bot/)
- The dashboard shows every leaderboard, for any period
- The dashboard's **Ships** tab shows who owns each ship
- The dashboard has a **Sign out** button
- **Member management:** admins can remove and restore members in the dashboard, or with `/members` in Discord. Rejected members no longer disappear from the dashboard
- **Personal tokens:** a member can have their own token, which always uploads as them. Nobody else can then use their name, and removing them stops it at once. **Settings** can switch off the shared token once everyone has one
- **Operations** tab with upcoming org operations and who signed up, planned with the Discord bot
- Docker images are also tagged with their version number, so update tools can follow new versions
- The new optional [Quantum Discord Bot](../quantum-discord-bot/) shows org stats, leaderboards, ships and blueprints from this server

### Changed
- The `mining`, `salvage` and `refining` leaderboards rank by SCU. They always showed 0 before, because sessions have no price when they are logged. Sessions already on the server count too
- "All time" keeps counting sessions after they are deleted at the end of the retention period. Sessions deleted before this update can't be recovered
- The dashboard says "Org" instead of "Clan"
- The server, desktop app and Discord bot now share one version number

### Removed
- `DISCORD_WEBHOOK_URL`, which never did anything. Discord posts replace it

### Fixed
- Members who aren't approved no longer appear in recent activity or the org member count (also used by the Discord bot)
- `today`, `week` and `month` could include up to a day too much
- The dashboard's **Approve** and **Reject** buttons did nothing, because the server's own security policy blocked them
- The dashboard's activity and counts refresh as soon as a member is approved or rejected
- The dashboard loads over plain `http://`, not only on `localhost` or behind HTTPS
- The generated Server ID and Auth Token are saved in the data folder, so replacing the Docker container no longer changes them

## [1.1.0] — 2026-06-11

### Added
- Initial release as **Quantum Org Server** (renamed from `clan-data-server`)
- Activity feed, blueprint index, and aggregated hangar overview across approved members
- Leaderboards ranked by sessions, payout, or activity within a configurable time window
- Org statistics by week/month/all-time, refreshed by a background `aggregateStats` job
- Member approval workflow (`pending` → `approved`/`rejected`)
- Browser-based admin dashboard for members, ships, blueprints, activity, and settings
- Configurable org name shown in the dashboard header and browser title
- Daily `cleanupOldData` job to prune sessions/activity past `DATA_RETENTION_DAYS`
- Docker image (published to GHCR on every push to `main`) and Docker Compose setup for VPS deployment
- Standalone Windows `.exe` build via `@yao-pkg/pkg`

### Security
- `AUTH_TOKEN` is no longer printed to the console on every boot — only once, when first generated
- Auth token comparison uses `crypto.timingSafeEqual` for constant-time checking
- Removed the permissive app-wide CORS middleware (the admin API doesn't need it)
- Parameterized previously string-interpolated SQL in the members, leaderboard, and stats-aggregation routes
- Docker image now runs as a non-root user
