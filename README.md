# Facet

Facet is a Chrome extension that copies a component from any website as a Markdown spec. Paste the spec into an AI coding tool, such as Claude Code, to rebuild the component.

You select a component and use it the way a visitor would. Facet records what changes when you hover, click, type or drag, so the spec covers behaviour as well as looks.

## Install

You need Chrome 116 or newer.

1. Get `facet-<version>.zip`, or build it with `npm run zip` (it lands in `dist/`).
2. Unzip it. You get a folder named `facet`.
3. Open `chrome://extensions` and turn on **Developer mode**.
4. Click **Load unpacked** and choose the `facet` folder.
5. Refresh any tabs that were already open.

To update, replace the folder's contents with the new version, click the reload icon on Facet's card, and refresh your tabs.

## Copy a component

1. Open Facet from the toolbar, or press `Alt+Shift+F`.
2. Click **Select component**, then click the part you want. Press `↑` for a bigger part, `↓` for a smaller one, or `Esc` to cancel.
3. Move your pointer off the component. Facet reads how it looks untouched, then starts recording by itself.
4. Use the component: hover, click, type, drag.
5. If you want something different from the original, write it in the box, for example "make the button green".
6. Click **Copy spec for AI** and paste it into your AI tool.

You can select several components in a row and copy their specs together. They stay in the panel until you close it.

### Getting a good spec

- **Pick one component at a time.** Facet records up to 600 elements. A card, menu or section works better than a whole page.
- **Pause for about a second on each thing you hover** so its animation can finish.
- **Try two or three of a repeated item**, such as links in a menu. You don't need to hover all of them.
- **Try every kind of control.** The panel names ones you haven't used yet.
- **Compare the result with the original.** Hover both side by side, since the spec can miss an effect.

## What the spec contains

| Section | What it tells the AI |
|---|---|
| Theme | Colours, fonts and variables the component uses |
| Structure | Elements, text, links and measured sizes |
| Images and Icons | Image addresses and SVG code |
| Styles at rest | CSS before anyone touches it |
| Interactions | What each hover, click, key press or drag changes, with timings |
| Changes by itself | Carousels and other automatic changes |
| Other screen sizes | Responsive rules found in the site's CSS |
| Not captured, Left out | What is unknown or didn't fit |

Sections with nothing to report are left out.

The standard spec is up to about 24,000 characters. Under **Details → Spec length** you can choose Short (about 8,000) or Full (about 80,000).

## Limits

- Facet can't run on pages Chrome protects, such as `chrome://` pages and the Chrome Web Store.
- Other screen sizes are read from the site's CSS and aren't measured.
- Some stylesheets can't be read. The spec says so when that happens.
- Content inside embedded frames isn't part of the surrounding component's spec.
- Facet doesn't take screenshots or supply font files.

## Privacy

Facet sends nothing over the network. The only thing it saves is your spec length setting. Specs leave the panel only when you copy them. Text you type while recording is replaced with `[typed text]`.

A spec does include the page's address, visible text and links, so check it before sharing one made on a private page.

Images, icons, text and fonts belong to the site you copied from. Use your own in anything you publish.

## Development

Facet is plain JavaScript with no build step. Load the project folder itself with **Load unpacked** to work on it.

| File | Job |
|---|---|
| `background.js` | Opens the panel when you click the icon |
| `content/guard.js` | Lets Facet handle clicks before the page does while you select |
| `content/inspector.js` | Selecting a component |
| `content/recorder.js` | Recording what changes |
| `panel/panel.js` | The side panel |
| `panel/spec.js` | Writing the Markdown spec |
| `test/` | Test pages and the checks that use them |

### Test

```bash
npm install
CHROME=/path/to/chrome npm test
```

`CHROME` must point to a Chrome or Chromium program. Two optional variables:

- `SHOTS=<folder>` saves screenshots and sample specs. The folder must exist.
- `NO_SANDBOX=1` turns off Chrome's sandbox, for systems where it can't start. The tests only open local pages.

The full run takes one to two minutes. Its last part measures speed and can fail on a busy computer.

### Release

1. Change `version` in `manifest.json` and `package.json`.
2. Run `npm test`.
3. Run `npm run zip` (needs Node 22.2 or newer).
