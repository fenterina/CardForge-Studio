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

### Updating CardForge Studio

If you have **v1.0.3 or earlier**, run the latest setup installer once to enable in-app updates. Setup upgrades your existing installation and keeps your library and settings.

Starting with **v1.3.14**, CardForge checks GitHub at startup, every five minutes, on wake, and when your connection returns. Click **Update** in the title bar or **Download update** in the library sidebar. You can continue working during the download. Save any open card, click **Restart to update**, and confirm when you’re ready. To check immediately or see your installed version, open **Settings**.

The portable edition shows **View update** in the same spot. It opens the release page where you can download the newer portable executable. Close the old copy and launch the new one to use the same library.

---

## Features

- **Spaces & Shared Spaces (Instant Teammate Sync):** Organize batches inside collapsible **Spaces** (just like projects/folders). Your **Personal** Space stays 100% local on your device. Sign in to create a **Shared Space**, share its invite code (`CF-XXXX-XXXX`) with workmates (`Editor` or `Viewer` access), and **drag any batch directly onto a Shared Space** in the sidebar — your workmates see the new batch and edits in real time via Supabase Realtime, with live **"Editing · Name"** presence pills and revision conflict protection.
- **Drag Batches Across Spaces & Drag Cards Across Batches:** Drag any batch row onto another Space in the sidebar to reorganize locally or publish straight to a Shared Space (dragging a Shared batch back to a Local Space creates a safe local copy). Drag cards onto any batch row to move cards.
- **Cloudflare R2 + Supabase Free-Tier Media Architecture:** Shared card metadata, auth, and instant Realtime sync run on **Supabase**, while artwork and compressed thumbnails work out of the box with Supabase Storage and support a one-command **Cloudflare R2** media proxy (`cloudflare/media-worker/`) for **10 GB free storage and \$0 egress** (5,000+ shared cards).
- **Filter-Ordered Downloads:** Batch image downloads (`PNG`, `JPEG`, `WebP`) and `.cardconjurer` exports strictly follow your active library filter and sort order regardless of which order you clicked card checkboxes.
- **Antigravity-Inspired Monochrome Studio UI:** Neutral obsidian/charcoal theme, crisp Inter typography, monochrome primary controls, and matching monochrome app icons.
- Borderless frames use white text for the title, type, rules, and flavor. Full-Art Translucent uses white for the type, rules, and flavor with a dark title. These defaults follow the displayed frame as you edit and export. Inline font-color codes still take precedence.
- Standard, full-art, and borderless frames share layout rules across the editor and downloads. The rules box follows the frame’s type bar. New artwork fits the art window by default. You can then pan or zoom it, and **Save to Batch** keeps that crop.
- In **New Card**, choose an existing batch or **Create new batch…**, enter its name, and set the **Print Type**. Both **Add to Batch** and **Create & Open in Editor** save those choices. Canceling leaves the batch list as it was.
- Drag a card onto a batch in the left sidebar to move it. To move several together, click **Select**, pick the cards, then drag any selected card onto the destination batch or choose **Move to…** in the selection bar. The library heading, search, **Filter**, and **Select** stay visible as you scroll.
- Use the pencil on a card to edit its library title, customer/order reference, and notes. The library hides CardConjurer title styling such as `{outline20}` and `{fontcolorwhite}` while preserving the printed design.
- Click the print-type badge at the upper right of a card to choose **H** (Holo), **F/B** (Front and back), or **F** (Front). A checkmark shows the current type. Choose **Unassigned** to clear it.
- Open **Settings → Choose folder** to set your image download location. CardForge creates three folders there, named `Front`, `Front-Back`, and `Holo`. Your first download also offers this choice. Changing the destination affects future downloads.
- Drag the library sidebar’s right edge to resize it, or use the button beside **All Works** to collapse and reopen it. CardForge remembers the layout on this device. Open **Settings** beside your account for **Open Library Folder** and **Local API & Agent**.
- Open **Filter** beside the library search box to choose a frame style, status, and sort order. CardForge remembers these choices across batches and app restarts. **Newest created** is the default, so editing an older card keeps its place. **Reset** restores all styles, all statuses, and newest created first.
- Click **Select** beside **Filter**, pick cards or click **Select all**, then choose **PNG**, **JPEG**, or **WebP** in the floating bar. **Download** renders each assigned card at full resolution into its matching folder. Unassigned cards stay selected so you can tag them and download again. Repeat downloads get numbered filenames. The online CardConjurer engine is required.
- Click the **Download PNG** arrow on a card to save its full-resolution image directly to its print-type folder. Choose a print type on the card to enable the arrow. **Export Batch** saves an editable `.cardconjurer` backup.
- **Delete** removes the selected cards after confirmation. **Done** exits selection mode.
- Image downloads use the editor’s **Show collector info** setting. It starts enabled and renders each card’s saved collector details, including its number, rarity, set, and artist.
- **Batches & Library Tab:** Organize card orders into batches, sort by **oldest or newest created/saved date**, search & filter by frame style or status (`Draft`, `Review`, `Ready`, `Exported`), duplicate previous cards as templates, and import/export `.cardconjurer` files.
- **Card Editor Tab (Full CardConjurer Engine):** Click any card in a batch to open and tweak it live — with direct **scroll-wheel zoom**, **click-and-drag art panning**, **double-click auto-fit**, and **Save to Batch (`Ctrl+S`)**. Saving an unassigned card asks you to choose Holo, Front and back, or Front. Cancel keeps the draft open. Cards with a print type save directly.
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

### Publishing an in-app update

1. Bump the version in `package.json` and `package-lock.json`, then commit and push the release source.
2. On Windows, run `npm run release:windows` with a GitHub release token in the `GH_TOKEN` environment variable. The command builds the x64 artifacts and uploads them to a draft release in this repository.
3. Check that the draft contains the setup executable, its `.blockmap`, `latest.yml`, and the portable executable from the same build. Publish it as the latest stable release under the matching `vX.Y.Z` tag. Installed apps discover it on their next check.

### Cloudflare R2 Media Worker (Optional — 10 GB Free Image Storage, \$0 Egress)

Shared Spaces work immediately out of the box using Supabase's private `cardforge-media` storage bucket. To upgrade shared image storage to **Cloudflare R2 (10 GB free / \$0 bandwidth)** for 5,000+ shared cards:

```bash
cd cloudflare/media-worker
npx wrangler login
npx wrangler r2 bucket create cardforge-media
npx wrangler deploy
```

Copy the deployed `https://cardforge-media.<your-subdomain>.workers.dev` URL into **CardForge Studio → Settings → Cloudflare R2 Media Worker URL** and click **Save**. The Worker verifies Space membership and edit roles directly against Supabase RLS using each user's JWT — no R2 credentials are ever stored in the desktop app.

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
