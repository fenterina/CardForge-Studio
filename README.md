# CardForge Studio

Standalone Windows desktop studio for creating, organizing, and editing custom trading cards in batches — with a Canva-style visual library, live embedded CardConjurer editor, and a built-in local API for AI agents and scripts.

## Features

- **Canva-Style Batches & Previous Works Tab:** Group orders into batches (e.g., `Batch 12.1.0`, `Holiday Rush`), search & filter by frame style or status (`Draft`, `Review`, `Ready`, `Exported`), duplicate past cards as templates, and see live card thumbnails at a glance.
- **One-Click Live Editing:** Click any card in a batch to open it directly in the embedded CardConjurer editor — no browser tabs, no manual `.cardconjurer` uploading, and no 5 MB browser storage cap on high-res artwork.
- **Standalone Desktop App:** Pin directly to the Windows taskbar or package as a portable `.exe` for GitHub Releases.
- **Direct Local API & CLI (No Browser Automation Needed):** External scripts and AI assistants can create batches, push ready-to-edit cards with local artwork, and open cards straight in the editor via `http://127.0.0.1:47821` or `node cli/add-card.mjs`.
- **`.cardconjurer` Compatible:** Import existing `.cardconjurer` files or export entire batches as `.cardconjurer` bundles and full high-res PNGs.

## Quick Start (Development)

```bash
npm install
npm start
```

## Build Downloadable Windows `.exe` (for GitHub Releases)

```bash
npm run build
```

This creates a standalone portable executable inside `dist/` (e.g., `CardForge Studio-1.0.0-win-portable.exe`) that anyone can download, run, and pin to their Windows taskbar.

> **Want to rename the app?** Edit `name`, `productName`, `build.appId`, and `build.productName` in `package.json`, then run `npm run build`.

## Direct AI / Script Access (Local REST API)

When CardForge Studio is running, a local-only API listens on `http://127.0.0.1:47821`:

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Check server status & library path |
| `GET` | `/api/batches` | List all batches and card counts |
| `POST` | `/api/batches` | Create a new batch (`{ "name": "Batch 12.2.0" }`) |
| `GET` | `/api/cards` | List cards (`?batchId=...&search=...&style=...&status=...`) |
| `POST` | `/api/cards` | Create 1 or more editable cards in a batch |
| `PATCH` | `/api/cards/:id` | Update card metadata, status, or card data |
| `POST` | `/api/cards/:id/open` | Focus the app and load the card live in the editor |
| `POST` | `/api/import` | Import a `.cardconjurer` file path into a batch |

### CLI Helper (works even when the app is closed)

```bash
node cli/add-card.mjs order.json --batch "Dec Orders" --open
```

## License

MIT
