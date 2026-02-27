# LinkedIn Cold Connector

A Chrome extension that auto-connects with LinkedIn profiles sourced from Google Sheets or LinkedIn Search results. Send connection requests or follow profiles in bulk — without a note.

## Features

- **Google Sheets Mode** — Paste a public Google Sheets URL, select the LinkedIn column, and start connecting
- **LinkedIn Search Mode** — Search by keyword, company, or location and connect/follow directly from search results
- **Background Processing** — Runs in a service worker so batch jobs persist even when the popup is closed
- **Progress Tracking** — Real-time progress bar, stats (connected / skipped / failed), and activity log
- **CSV Download** — Export fetched sheet data as CSV
- **Smart Button Detection** — Multiple strategies to find and click the Connect / Follow button on any profile layout
- **Configurable Delay** — Set delay between requests (3–30 seconds) with random jitter to avoid rate-limiting

## Installation

1. Clone this repository:
   ```bash
   git clone https://github.com/gauravbatule/linkedin-cold-connector.git
   ```
2. Open Chrome and navigate to `chrome://extensions/`
3. Enable **Developer mode** (toggle in the top-right corner)
4. Click **Load unpacked** and select the cloned project folder
5. Pin the extension from the toolbar for quick access

## Usage

### Google Sheets Mode

1. Create a Google Sheet with LinkedIn profile URLs in one column
2. Make the sheet publicly accessible (*Anyone with the link can view*)
3. Paste the Sheet URL in the extension popup
4. Click **Fetch Columns** and select the column containing LinkedIn URLs
5. Set your start / end row range and delay between requests
6. Click **Start Connecting**

### LinkedIn Search Mode

1. Switch to the **LinkedIn Search** tab in the popup
2. Enter keywords (e.g. *"Angel Investor"*, *"CTO"*), company, and/or location
3. Choose the action — **Connect** or **Follow**
4. Set the number of search pages to scrape and delay
5. Click **Start Connecting / Following**

## Permissions

| Permission | Purpose |
|---|---|
| `activeTab` | Access the current tab for content script injection |
| `storage` | Persist user settings and batch state across sessions |
| `scripting` | Inject connection scripts into LinkedIn tabs |
| `tabs` | Create and manage background tabs for batch processing |

## Tech Stack

- Chrome Extension Manifest V3
- Vanilla JavaScript (no frameworks or dependencies)
- CSS custom properties with a dark glassmorphism theme

## Project Structure

```
├── manifest.json      # Extension configuration
├── popup.html         # Popup UI markup
├── popup.css          # Popup styles (dark theme)
├── popup.js           # Popup logic (tabs, sheets, search)
├── background.js      # Service worker (batch processing)
├── content.js         # Content script (LinkedIn page helpers)
├── content.css        # Content script styles (toast notifications)
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

## Author

Created by **[Gaurav Batule](https://www.linkedin.com/in/gaurav-batule/)**

## Disclaimer

This tool is intended for personal productivity and networking. Use it responsibly and in accordance with LinkedIn's Terms of Service. The author is not responsible for any account restrictions resulting from automated activity.

## License

[MIT](LICENSE)
