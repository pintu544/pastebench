# PasteBench

**Live:** https://pintu544.github.io/pastebench/ · Try a tool instantly: [#sample=cron](https://pintu544.github.io/pastebench/#sample=cron), [#sample=jwt](https://pintu544.github.io/pastebench/#sample=jwt), [#sample=csv](https://pintu544.github.io/pastebench/#sample=csv)

PasteBench detects copied data and opens the tools that fit it. It puts everyday formatting, inspection, and conversion tasks in one browser tab. There are no runtime dependencies, accounts, uploads, or external assets.

## Run it

Open `index.html` in a current browser. Paste or type into the paste zone, choose one of the ten samples, or select **Watch 45s demo** for a captioned tour. The tour can pause or end early and restores the previous paste when it finishes. Use Ctrl+K or Cmd+K to focus the editor and Esc to clear it.

Copy and download buttons export complete results, including when the on-screen preview is shortened. If the browser blocks clipboard access, PasteBench selects the output for manual copying.

## Tools

| Format | Actions |
| --- | --- |
| JSON | Pretty-print, minify, inspect tree stats, generate TypeScript, copy, or download |
| JWT | Decode header and payload. Inspect the `exp` claim and copy results |
| Cron | Describe five-field schedules and list the next five runs in UTC |
| Unix timestamp | Read local, UTC, and relative time. Copy ISO 8601 |
| Color | Convert hex, RGB, and HSL. Check black and white contrast and copy shades or tints |
| URL | Inspect components, edit query parameters, and copy the rebuilt URL |
| CSV / TSV | Preview values, infer types, inspect numeric column stats, and download typed JSON |
| .env | List keys with values masked by default and flag repeated or empty values |
| Base64 | Decode UTF-8 text |
| Plain text | Count words, characters, and lines. Convert case, slugify, or encode to Base64 |

## Test

Run with Node.js 20 or newer.

```sh
node --test
```

`core.js` is shared by the browser and the tests. It exports `window.PasteBenchCore` in the browser and `module.exports` in Node. `app.js` connects it to the page.

## Behavior and limits

- The format and confidence are deterministic heuristics. An ambiguous token can match more than one format. Bare 10/13-digit integers inside a plausible 2000-2100 window are treated as Unix seconds/milliseconds; long phone/order IDs outside it stay plain text.
- **JWT signature not verified.** Expiry reflects only the pasted `exp` claim and the device clock. Decoded claims are untrusted.
- Cron uses UTC, allows month and weekday names, and searches strictly after the starting instant. When both day fields are restricted, either may match. Five-field syntax supports lists, inclusive ranges, and steps on wildcards or ranges. [Cron reference](https://man7.org/linux/man-pages/man5/crontab.5.html)
- Color contrast uses WCAG relative luminance and composites translucent colors against each opaque background. AA and AAA labels refer to normal-size text. [WCAG contrast reference](https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum.html)
- The first CSV or TSV row supplies column names. Empty cells become `null`. Mixed columns and numeric identifiers with leading zeros stay strings.
- Clicks saved is a per-tab estimate of the steps skipped on successful copies and requested downloads. It uses fixed values per action.
- Recent activity keeps up to 12 format labels, character counts, and times on this device. Pasted values, query edits, and decoded results stay in memory. **Clear history** removes the stored entries. Where localStorage is unavailable, activity lasts for the current tab.

## Credits

Built for the Silicon Valley Buildathon from the maintainer's PasteBench brief. The interface, inline SVG icons, and sample data were created for PasteBench. No reused assets or third-party libraries.

## Iteration log

Strict review of v1 found detector false positives; v2 fixed and regression-tested them
(29 node:test cases): five bare numbers are no longer cron, Base64 tokens are no longer
read as `.env`, prose/math (`x = 5`) and query strings stay text, two-line prose is not
CSV, phone-like IDs are not timestamps, `#` inside unquoted env values is kept, Esc only
clears a focused paste zone (and restores text after the demo), plus CSP `connect-src 'none'`.
