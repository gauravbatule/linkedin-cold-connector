# LinkedIn Cold Connector

![Version](https://img.shields.io/badge/version-1.0.0-blue)
![Manifest](https://img.shields.io/badge/Manifest-V3-green)
![License](https://img.shields.io/badge/license-MIT-brightgreen)
![Platform](https://img.shields.io/badge/platform-Chrome-yellow)

A Chrome extension that auto-connects with LinkedIn profiles sourced from Google Sheets or LinkedIn Search results. Send connection requests or follow profiles in bulk — without a note.

---

## Table of Contents

- [Features](#features)
- [Installation](#installation)
- [Usage](#usage)
  - [Google Sheets Mode](#google-sheets-mode)
  - [LinkedIn Search Mode](#linkedin-search-mode)
- [How It Works](#how-it-works)
- [Configuration](#configuration)
- [Permissions](#permissions)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [Author](#author)
- [Disclaimer](#disclaimer)
- [License](#license)

---

## Features

### Core Features
- **Google Sheets Mode** — Paste a public Google Sheets URL, select the LinkedIn column, and start connecting to hundreds of profiles automatically.
- **LinkedIn Search Mode** — Search by keyword, job title, company, or location and connect/follow directly from LinkedIn search results.
- **Background Processing** — Runs entirely in a Manifest V3 service worker so batch jobs continue running even when the popup is closed or the browser is minimized.
- **Progress Tracking** — Real-time progress bar with stats (connected / skipped / failed) and a timestamped activity log that persists across popup opens.

### Additional Features
- **CSV Download** — Export the full fetched Google Sheet data as a `.csv` file for record-keeping or further processing.
- **Smart Button Detection** — Uses multiple strategies (direct button scan, "More actions" dropdown, overflow menus) to find and click the Connect or Follow button on any LinkedIn profile layout.
- **Configurable Delay** — Set a delay between requests (3–30 seconds). A random jitter of up to 3 seconds is added automatically to mimic human behaviour and reduce rate-limiting risk.
- **Session Persistence** — Settings (Sheet URL, delay) and batch state are saved in `chrome.storage.local` and restored when the popup reopens, including mid-batch resume after a service-worker restart.
- **Paginated Sheet Fetching** — Fetches Google Sheet data in chunks of 500 rows, so very large sheets are handled without hitting Google's API limits.
- **Deduplication** — Duplicate LinkedIn profile URLs collected during search scraping are removed automatically before processing.

---

## Installation

### From Source (Developer Mode)

1. **Clone this repository:**
   ```bash
   git clone https://github.com/gauravbatule/linkedin-cold-connector.git
   cd linkedin-cold-connector
   ```

2. **Open Chrome** and navigate to:
   ```
   chrome://extensions/
   ```

3. **Enable Developer mode** using the toggle in the top-right corner.

4. Click **Load unpacked** and select the cloned project folder.

5. The extension icon will appear in the Chrome toolbar. Click the puzzle icon (🧩) and **pin** LinkedIn Cold Connector for quick access.

> **Note:** No build step or dependency installation is required. The extension runs entirely from the source files.

---

## Usage

### Google Sheets Mode

This mode reads LinkedIn profile URLs from a Google Spreadsheet and processes them in bulk.

**Prerequisites:**
- A Google Sheet with a column containing LinkedIn profile URLs (e.g. `https://www.linkedin.com/in/someprofile`).
- The sheet must be shared as *Anyone with the link can view* (no sign-in required).

**Steps:**

1. Open the extension popup by clicking the toolbar icon.
2. Make sure the **Google Sheet** tab is active (it is by default).
3. Paste your Google Sheet URL into the *Google Sheet URL* field.
4. Click **Fetch Columns**. The extension will retrieve all columns (paginated for large sheets).
5. Use the **Select LinkedIn Column** dropdown to pick the column that holds profile URLs. Columns with "linkedin" in their header are pre-selected automatically.
6. Set the **Start Row** and **End Row** to define the range you want to process.
7. Adjust the **Delay Between Requests** slider (3–30 seconds).
8. Click **Start Connecting**.

> **Tip:** Click **Download CSV** after fetching to export the raw sheet data locally.

---

### LinkedIn Search Mode

This mode scrapes LinkedIn search results pages and processes the discovered profiles.

**Steps:**

1. Open the extension popup and click the **LinkedIn Search** tab.
2. Fill in one or more of:
   - **Keywords / Job Role** — e.g. `"Angel Investor"`, `"CTO"`, `"Venture Capital"`
   - **Company** *(optional)* — e.g. `"Google"`, `"Sequoia Capital"`
   - **Location** *(optional)* — e.g. `"San Francisco"`, `"India"`
3. Set **Pages to Scrape** — each page yields approximately 10 profiles.
4. Choose **Action**: `Connect` or `Follow`.
5. A preview line will appear showing what the search will do and the estimated profile count.
6. Click **Start Connecting / Following**.

> **Tip:** Keep the number of pages reasonable (3–10) to avoid triggering LinkedIn's automated-activity detection.

---

## How It Works

### Architecture Overview

```
Popup (popup.html / popup.js)
  │
  ├── Reads Google Sheet via Google Visualization API (gviz/tq endpoint)
  ├── Sends startBatch / startSearch messages to background
  └── Polls background every 1.5 s for progress updates
  
Background Service Worker (background.js)
  │
  ├── Receives startBatch — runs runBatchLoop() over a list of profile URLs
  ├── Receives startSearch — runs runSearchAndProcess():
  │     ├── Opens each search result page in a hidden tab
  │     ├── Injects extractProfileLinks() to scrape profile URLs
  │     └── Deduplicates, then hands off to runBatchLoop()
  └── For each profile URL, opens a hidden tab and injects:
        ├── performConnect() — locates and clicks "Connect", handles modal
        └── performFollow()  — locates and clicks "Follow"

Content Script (content.js)
  └── Always injected on linkedin.com pages; provides getPageInfo()
      and clickConnectButton() helpers for direct tab interactions
```

### Connection Flow

1. The background worker creates a hidden Chrome tab for the target LinkedIn profile.
2. It waits up to 20 seconds for the tab to fully load, then waits an additional 5 seconds for LinkedIn's Single-Page Application to hydrate.
3. The `performConnect` script is injected and tries three strategies:
   - **Strategy 1 — Direct button:** Scans all `<button>`, `<a>`, and `[role="button"]` elements for one with text `"connect"` or an aria-label containing `"invite"` and `"connect"`.
   - **Strategy 2 — More actions dropdown:** Finds and clicks the "More" / "More actions" button, then looks inside the dropdown for a "Connect" menu item.
   - **Strategy 3 — Follow → More → Connect:** If a "Follow" button is visible, looks for an overflow/more button in the same action area and searches its dropdown for "Connect".
4. After clicking "Connect", the modal dialog is handled: "Send Without a Note" is clicked if present, otherwise "Send Now" / "Send".
5. The hidden tab is closed, and the result (`connected`, `already_connected`, `skipped`, or `failed`) is returned to the batch loop.
6. A configurable delay (plus random jitter) is applied before the next profile.

### State Persistence

All batch state (URLs, progress counters, logs, running flag) is written to `chrome.storage.local` after every step. If the service worker is terminated by the browser (which Chrome does after ~30 seconds of inactivity), it will automatically re-read the state on the next wake-up and resume the batch loop from where it left off.

---

## Configuration

| Setting | Location | Default | Range | Description |
|---|---|---|---|---|
| Google Sheet URL | Popup — Sheet tab | (sample URL) | — | URL of a public Google Spreadsheet |
| LinkedIn Column | Popup — Sheet tab | Auto-detected | — | Column containing LinkedIn profile URLs |
| Start Row | Popup — Sheet tab | 2 | ≥ 1 | First data row to process (1-indexed after header) |
| End Row | Popup — Sheet tab | 50 | ≥ 1 | Last data row to process |
| Keywords | Popup — Search tab | — | — | Job title, role, or interest to search for |
| Company | Popup — Search tab | — | — | Company name filter (optional) |
| Location | Popup — Search tab | — | — | Geographic filter (optional) |
| Pages to Scrape | Popup — Search tab | 3 | 1–100 | Number of LinkedIn search result pages to scrape |
| Action | Popup — Search tab | Connect | Connect / Follow | Whether to send a connection request or follow the profile |
| Delay | Popup — Shared | 8 s | 3–30 s | Base delay between each profile request; up to 3 s of random jitter is added |

> Settings are automatically saved to `chrome.storage.local` and restored on the next popup open.

---

## Permissions

| Permission | Purpose |
|---|---|
| `activeTab` | Access the currently active tab when needed for content script injection |
| `storage` | Persist user settings (Sheet URL, delay) and batch state across popup opens and service-worker restarts |
| `scripting` | Inject `performConnect`, `performFollow`, and `extractProfileLinks` functions into LinkedIn and search-result tabs |
| `tabs` | Create hidden background tabs for each LinkedIn profile and search results page; remove tabs after processing |

### Host Permissions

| Host | Purpose |
|---|---|
| `https://www.linkedin.com/*` | Open profile pages and search result pages; inject content scripts |
| `https://linkedin.com/*` | Catch non-www LinkedIn URLs |
| `https://docs.google.com/*` | Fetch spreadsheet data via the Google Visualization (`gviz/tq`) endpoint |
| `https://sheets.googleapis.com/*` | Future support for the Google Sheets REST API |

---

## Tech Stack

| Technology | Details |
|---|---|
| **Chrome Extension Manifest V3** | Service worker-based background processing; `chrome.scripting` for tab injection |
| **Vanilla JavaScript** | No frameworks or external dependencies — pure ES2020+ with `async/await` |
| **CSS Custom Properties** | Dark glassmorphism theme using CSS variables, backdrop-filter, and gradient borders |
| **Google Visualization API** | `gviz/tq` endpoint used to read public Google Sheets without OAuth |
| **Chrome Storage API** | `chrome.storage.local` for settings persistence and mid-batch state recovery |
| **Chrome Tabs API** | Background tab creation, load detection, and cleanup |
| **Chrome Scripting API** | Dynamic function injection into LinkedIn pages |

---

## Project Structure

```
linkedin-cold-connector/
├── manifest.json        # Extension metadata, permissions, and entry points
├── popup.html           # Extension popup UI — markup for both modes
├── popup.css            # Popup styles — dark glassmorphism theme, responsive layout
├── popup.js             # Popup logic — tab switching, sheet fetching, search preview,
│                        #   start/stop controls, progress polling, CSV download
├── background.js        # Service worker — owns the entire batch processing loop,
│                        #   scrapes LinkedIn search pages, opens hidden tabs,
│                        #   injects connect/follow scripts, persists state
├── content.js           # Content script — injected on all linkedin.com pages;
│                        #   exposes getPageInfo() and clickConnectButton() helpers
├── content.css          # Content script styles — toast notification styling
├── LICENSE              # MIT License
└── icons/
    ├── icon16.png       # 16×16 toolbar icon
    ├── icon48.png       # 48×48 extension management icon
    └── icon128.png      # 128×128 Chrome Web Store icon
```

### Key Files Explained

**`manifest.json`**  
Defines the extension name, version, permissions, host permissions, the popup entry point (`popup.html`), the service worker (`background.js`), and the content script (`content.js`) that runs on `https://www.linkedin.com/*`.

**`background.js`**  
The heart of the extension. Listens for `startBatch`, `startSearch`, `stopBatch`, `getStatus`, and `clearStatus` messages from the popup. Implements:
- `runBatchLoop()` — sequential processing of a list of profile URLs
- `runSearchAndProcess()` — scrapes LinkedIn search pages, then calls `runBatchLoop()`
- `connectToProfile()` / `followProfile()` — open a hidden tab, inject the action script, return the result
- `performConnect()` / `performFollow()` — injected into LinkedIn tabs to locate and click the correct button
- `extractProfileLinks()` — injected into search result pages to collect profile URLs

**`popup.js`**  
Handles all user interactions in the popup. Implements paginated Google Sheet fetching via the `gviz/tq` endpoint, sends messages to the background worker to start or stop jobs, and polls every 1.5 seconds for status updates to keep the progress UI in sync.

**`content.js`**  
A lightweight always-on content script injected into every LinkedIn page. Provides `getPageInfo()` (current URL, name, title, login state) and a basic `clickConnectButton()` helper.

---

## Troubleshooting

### "Connect button not found" in the log
- LinkedIn occasionally changes its page structure. Try increasing the delay to 10–15 seconds to give the page more time to hydrate.
- Make sure you are logged in to LinkedIn before starting a batch. The extension cannot log you in.
- Some profiles (e.g. LinkedIn Premium members, pages, or 1st-degree connections) do not show a Connect button by design.

### Sheet fetch fails with "HTTP 400" or "Could not parse spreadsheet response"
- Confirm the sheet is shared as *Anyone with the link can view*.
- Make sure the URL includes the correct `gid=` parameter if the data is on a non-default tab.
- Check that the Sheet URL contains `/spreadsheets/d/<ID>/`.

### The batch stops after the popup is closed
- This should not happen — the service worker is designed to persist. If it does, re-open the popup; the worker will resume from its last saved state automatically.
- If Chrome has shut down entirely, re-open the popup and the batch will resume from where it left off.

### "Login required" errors
- You must be signed in to LinkedIn in the same Chrome profile where the extension is installed.
- If LinkedIn presents a CAPTCHA or security challenge, complete it manually, then restart the batch.

### Weekly invitation limit reached
- LinkedIn enforces weekly connection invite limits. The extension detects the "Got it" / limit warning modal and logs it as a failure. Wait until the limit resets (typically Monday) before running another batch.

---

## Contributing

Contributions, bug reports, and feature requests are welcome!

1. **Fork** the repository on GitHub.
2. **Create a branch** for your change:
   ```bash
   git checkout -b feature/my-improvement
   ```
3. **Make your changes** — keep them focused and minimal.
4. **Test manually** by loading the unpacked extension in Chrome.
5. **Submit a pull request** with a clear description of what was changed and why.

### Coding Guidelines
- Vanilla JavaScript only — no build tools, no npm packages.
- Follow the existing code style (2-space indentation, single quotes, `async/await`).
- Keep injected scripts (those passed to `chrome.scripting.executeScript`) self-contained — they cannot reference outer-scope variables.

---

## Author

Created by **[Gaurav Batule](https://www.linkedin.com/in/gaurav-batule/)**

---

## Disclaimer

This tool is intended for **personal productivity and networking only**. Use it responsibly and in accordance with [LinkedIn's User Agreement](https://www.linkedin.com/legal/user-agreement) and [Professional Community Policies](https://www.linkedin.com/legal/professional-community-policies). Sending large volumes of automated connection requests may violate LinkedIn's terms and could result in temporary or permanent account restrictions. The author is not responsible for any consequences arising from the use of this extension.

---

## License

[MIT](LICENSE)
