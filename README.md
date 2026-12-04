# GP — AI Copilot Chrome Extension

A Manifest V3 Chrome extension (`v2.8.28`) that answers screenshot queries and assists with writing, summarizing, translating, and grammar checking.

## Features

- **Screenshot Crop & Solve:** Capture and crop any area on the active webpage (`Ctrl+E` / `Command+E` on Mac, `Q`, or the on-page `✂️` icon).
- **AI Copilot Chat:** Open the in-page assistant (`Ctrl+K` / `Command+K`) for writing, math, and translation tasks.
- **Right-Click Context Menu:** Select text on any page and click **`✂️ Solve with GP [Q]`**.
- **Google Forms Support:** Quick **`⚡ Ask GP`** trigger directly on form questions.
- **Extension Popup:** Solve typed or pasted questions directly from the popup, view the last cropped image preview, and restore the on-page scissors icon if dismissed.
- **Model & API Key Options:** Configure the Gemini model (`gemini-2.0-flash`, `gemini-1.5-flash`, `gemini-1.5-pro`) and optional Gemini API key on the Options page.

## Keyboard Shortcuts

| Action | Shortcut |
| --- | --- |
| Crop & Solve | `Ctrl+E` (`Command+E` on Mac) or `Q` |
| Open AI Copilot Chat | `Ctrl+K` (`Command+K` on Mac) |
| Close Overlay | `Q` or `Esc` |

## Installation (Load Unpacked)

1. Clone this repository:
   ```bash
   git clone https://github.com/gauravpatoliya19-cell/chrome_extensions.git
   ```
2. Open Google Chrome and navigate to `chrome://extensions/`.
3. Enable **Developer mode** (toggle in the top-right corner).
4. Click **Load unpacked** and select the `chrome_extensions` folder.

## Project Structure

```text
chrome_extensions/
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── background.js      # Background service worker (context menu, commands, solver)
├── content.css        # In-page overlay and widget styles
├── content.js         # Content script for cropper, chat, and page interactions
├── manifest.json      # Extension manifest (Manifest V3)
├── options.html       # Settings page UI
├── options.js         # Settings storage logic
├── popup.html         # Extension popup UI
└── popup.js           # Extension popup logic
```
