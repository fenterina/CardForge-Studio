# CardForge Studio

A standalone Windows desktop app for creating, organizing, and editing custom trading cards in batches — with a visual Canva-style library, a live CardConjurer editor, and an embedded **Sheets / Web** tab for your order spreadsheets.

---

## Download & Install (Windows — No Coding Required)

You do **not** need Node.js, Git, or any programming tools to use CardForge Studio.

1. Go to the **[Latest Release page](https://github.com/fenterina/CardForge-Studio/releases/latest)**.
2. Under **Assets**, download the Windows portable `.exe`.
3. Double-click the downloaded `.exe` file to open **CardForge Studio**.
   - *Windows SmartScreen note:* Because this is a free, unsigned indie app, Windows may show a *"Windows protected your PC"* popup the first time you open it. Click **More info** -> **Run anyway**.
4. *(Optional)* Right-click the **CardForge Studio** icon on your taskbar and click **Pin to taskbar** for 1-click access anytime.

Your batches, saved cards, artwork, and pinned Google Sheets links are automatically saved on your PC (`%AppData%\CardForge Studio\library`) so you never lose your work between updates.

---

## Features

- Use the pencil on a card to edit its library title, customer/order reference, and notes. The library hides CardConjurer title styling such as `{outline20}` and `{fontcolorwhite}` while preserving the printed design.
- Click **Select** beside the sort menu to work with multiple cards. Click cards individually or use **Select all** in the floating bottom bar to select every card in the current filtered view. Use the bar to download full-resolution PNG, JPEG, or WebP files, or to delete the selection after confirmation. **Done** exits selection mode. Image downloads use the online CardConjurer engine.
- **Batches & Library Tab:** Organize card orders into batches, sort by **oldest or newest created/saved date**, search & filter by frame style or status (`Draft`, `Review`, `Ready`, `Exported`), duplicate previous cards as templates, and import/export `.cardconjurer` files.
- **Card Editor Tab (Full CardConjurer Engine):** Click any card in a batch to open and tweak it live — with direct **scroll-wheel zoom**, **click-and-drag art panning**, **double-click auto-fit**, **Save to Batch (`Ctrl+S`)**, and full high-res **Export PNG**.
- **Browser Tab:** Built-in general browser right next to the Card Editor for searching Google, opening **Canva** reference libraries, **Scryfall**, or shared **Google Sheets** links. Paste any URL or search query, click **`+ Pin Link`** to save 1-click bookmarks, or use the external-browser button to open pages that require Google Sign-In in your system browser.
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

To package a standalone Windows portable `.exe` into `dist/`:

```bash
npm run build
```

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
