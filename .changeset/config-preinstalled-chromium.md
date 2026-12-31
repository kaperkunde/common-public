---
"@kaperkunde/config": minor
---

The Playwright preset finds a preinstalled Chromium by itself: with neither `PLAYWRIGHT_CHROMIUM_EXECUTABLE` nor `PW_CHROMIUM_PATH` set, it launches the file `chromium` in `PLAYWRIGHT_BROWSERS_PATH` when there is one, as in cloud sandboxes. Elsewhere nothing changes. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to an empty string to use the browser Playwright downloaded.
