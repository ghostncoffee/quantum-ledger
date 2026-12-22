# Quantum Ledger

This repository contains three independent projects:

- **[`quantum-ledger/`](quantum-ledger/)** — the local-first desktop app for tracking your Star Citizen economy. Mining runs, hauling contracts, trading, refining, salvage, blueprints, crew payouts, vehicle fleets, and more. Your data is stored on your machine, with optional sync to a self-hosted org server. See [its README](quantum-ledger/README.md) for full features and download links, or [its CHANGELOG](quantum-ledger/CHANGELOG.md) for release notes.
- **[`quantum-org-server/`](quantum-org-server/)** — an optional, self-hosted server that org leaders can run so the desktop app can sync member activity in real time. Provides a web admin dashboard, blueprint and hangar tracking, leaderboards, and a member approval system. Available as a Docker image (Linux/VPS) or a standalone Windows `.exe`. See [its README](quantum-org-server/README.md) for setup instructions, or [its CHANGELOG](quantum-org-server/CHANGELOG.md) for release notes.
- **[`quantum-discord-bot/`](quantum-discord-bot/)** — an optional Discord bot that shows org stats, leaderboards, ships and blueprints from a Quantum Org Server, plans org operations, lets officers manage members, and can post weekly summaries, blueprint unlocks and approval requests by itself. Each org self-hosts its own copy alongside its org server. See [its README](quantum-discord-bot/README.md) for setup instructions, or [its CHANGELOG](quantum-discord-bot/CHANGELOG.md) for release notes.

Each project has its own `package.json`, dependencies, and build/run scripts, and is deployed separately. All three share one version number, set with `node scripts/set-version.js <version>`. When a new version number reaches `main`, GitHub builds and publishes its [release](https://github.com/ghostncoffee/quantum-ledger/releases).

## Quick start

### Desktop app (development)

```bash
cd quantum-ledger
npm install
cd client && npm install && cd ..
cd server && npm install && cd ..
npm run dev:server   # terminal 1 — Express API on :3001
npm run dev:client   # terminal 2 — Vite dev server on :5173
```

### Org server (development)

```bash
cd quantum-org-server
npm install
npm run dev
# On first run, SERVER_ID and AUTH_TOKEN are generated and saved to data/.env (the token is also printed once)
# Open http://localhost:3100/ and sign in with ADMIN_TOKEN, which is generated and saved the same way
```

### Org server (Docker / VPS)

```bash
cd quantum-org-server
touch .env
mkdir -p data && sudo chown 1000:1000 data   # the container's user needs to write here
docker compose up -d
```

## Container images

`quantum-org-server` and `quantum-discord-bot` are published to GHCR on every push to `main`, tagged both `:latest` and with their current version (e.g. `:2.0.0`):

- `ghcr.io/ghostncoffee/quantum-org-server:<version>`
- `ghcr.io/ghostncoffee/quantum-discord-bot:<version>`

The versioned tags work with image-update-automation tools (e.g. Keel, Flux, Argo CD Image Updater) that watch a registry for new semver tags and roll deployments forward automatically. A version's tag is pushed again by every later change on `main` until the version number goes up, so pin an image digest if you need one that never changes.

## License

MIT — free to use, modify, and distribute.

See [LICENSE](LICENSE) for the full text. Based on [Star Citizen Ledger](https://github.com/Axiomancer/star-citizen-ledger) by Axiomancer. The exception is the telemetry schema in the desktop app, which is covered by the [Star Citizen Developer Terms and Licence](quantum-ledger/third_party/starcitizen-sdk/).

*Not affiliated with Cloud Imperium Games or the Star Citizen project.*
