# Quantum Ledger

This repository contains two independent projects:

- **[`quantum-ledger/`](quantum-ledger/)** — the local-first desktop app for tracking your Star Citizen economy. Mining runs, hauling contracts, trading, refining, salvage, blueprints, crew payouts, vehicle fleets, and more. Your data is stored on your machine, with optional sync to a self-hosted org server. See [its README](quantum-ledger/README.md) for full features and download links, or [its CHANGELOG](quantum-ledger/CHANGELOG.md) for release notes.
- **[`quantum-org-server/`](quantum-org-server/)** — an optional, self-hosted server that org leaders can run so the desktop app can sync member activity in real time. Provides a web admin dashboard, blueprint and hangar tracking, leaderboards, a member approval system, and an optional built-in [Discord bot](quantum-org-server/DISCORD.md). Available as a Docker image (Linux/VPS) or a standalone Windows `.exe`. See [its README](quantum-org-server/README.md) for setup instructions, or [its CHANGELOG](quantum-org-server/CHANGELOG.md) for release notes.

Each project has its own `package.json`, dependencies, and build/run scripts, and is deployed separately. Both share one version number, set with `node scripts/set-version.js <version>`. When a new version number reaches `main`, GitHub builds and publishes its [release](https://github.com/ghostncoffee/quantum-ledger/releases).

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

`quantum-org-server` is published to GHCR on every push to `main`, tagged both `:latest` and with its current version (e.g. `:2.0.0`):

- `ghcr.io/ghostncoffee/quantum-org-server:<version>`

The versioned tags work with image-update-automation tools (e.g. Keel, Flux, Argo CD Image Updater) that watch a registry for new semver tags and roll deployments forward automatically. A version's tag is pushed again by every later change on `main` until the version number goes up, so pin an image digest if you need one that never changes.

