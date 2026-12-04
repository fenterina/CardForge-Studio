# CardForge Studio

A Windows desktop app for creating custom trading cards in CardConjurer, organizing orders into batches, and exporting finished cards as PNG, JPEG, or WebP images.

---

## Install on Windows (x64)

[Download the Windows setup installer](https://github.com/fenterina/CardForge-Studio/releases/latest/download/CardForge-Studio-Setup-x64.exe)

1. If CardForge Studio is already open, save any card you’re editing with **Save to Batch**, then close the app.
2. Double-click `CardForge-Studio-Setup-x64.exe` and follow the setup wizard. The installer includes everything needed to run the app. Windows may show a SmartScreen prompt because this early build is unsigned.
3. Open **Start → CardForge Studio**. If your taskbar still opens an older portable copy, unpin that shortcut and pin the app you just installed.

**Upgrading from the early portable build?** Setup uses the same local library at `%APPDATA%\CardForge Studio\library` by default. Your existing batches, cards, and artwork appear when you open the installed app.

**Prefer the portable edition?** Under **Assets**, download the file ending in `-win-portable.exe` and double-click it to launch. [View release downloads](https://github.com/fenterina/CardForge-Studio/releases/latest)

---

## Features

- Use the pencil on a card to edit its library title, customer/order reference, and notes. The library hides CardConjurer title styling such as `{outline20}` and `{fontcolorwhite}` while preserving the printed design.
- Click **Select** beside the sort menu to work with multiple cards. Click cards individually or use **Select all** in the floating bottom bar to select every card in the current filtered view. Use the bar to download full-resolution PNG, JPEG, or WebP files, or to delete the selection after confirmation. **Done** exits selection mode. Image downloads use the online CardConjurer engine.
- **Batches & Library Tab:** Organize card orders into batches, sort by **oldest or newest created/saved date**, search & filter by frame style or status (`Draft`, `Review`, `Ready`, `Exported`), duplicate previous cards as templates, and import/export `.cardconjurer` files.
- **Card Editor Tab (Full CardConjurer Engine):** Click any card in a batch to open and tweak it live — with direct **scroll-wheel zoom**, **click-and-drag art panning**, **double-click auto-fit**, **Save to Batch (`Ctrl+S`)**, and full high-res **Export PNG**.
- The **Browser** tab lets you open Canva references, Scryfall, and shared Google Sheets alongside the editor. Press **Ctrl+T** to open another tab, or use **Open current tab in system browser** for pages that need an external sign-in.
- **Local Automation API:** Built-in local API (`http://127.0.0.1:47821`) so scripts and AI assistants can create batches, push ready-to-edit cards with artwork, and open cards directly in the editor.

---

## For Developers (Building from Source)

Requires [Node.js](https://nodejs.org/) (v18+).

```bash
git clone https://github.com/fenterina/CardForge-Studio.git
cd CardForge-Studio
npm install
npm start
```

To build Windows downloads locally, run one of these commands from the project folder. The executables are written to `dist/`.

| Command | Output |
| --- | --- |
| `npm run build` | Portable executable |
| `npm run build:installer -- --x64` | Windows x64 setup installer and portable executable |

### Local REST API (`http://127.0.0.1:47821`)

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Check server status & library path |
| `GET` | `/api/batches` | List all batches and card counts |
| `POST` | `/api/batches` | Create a new batch (`{ "name": "Batch 12.2.0" }`) |
| `GET` | `/api/cards` | List cards (`?batchId=&search=&style=&status=&sort=created-asc`) |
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
