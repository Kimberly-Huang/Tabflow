# Working on TabFlow

TabFlow 3.0 is a Manifest V3 extension. The installable source lives exclusively under extension/. Users do not need Node or a backend.

## Install and upgrade

Read README.md or README.zh-CN.md. For an existing unpacked installation, keep the same directory and ID. Back up the current files, reload the extension after updating and confirm the reading list before clearing legacy sync data. Keep credentials and real browsing data out of tests, logs and examples.

## Checks

Use Node 22.13+ and npm ci --ignore-scripts. Run npm test, npm run package and npm run test:browser. The last step needs Chromium or a Chrome for Testing executable specified through TEST_CHROME. Browser tests use a fresh profile and synthetic pages. Never test closing tabs in a personal profile.

Keep scripts/package.js in sync with extension assets. Check the extracted ZIP has manifest.json at its root and no personal config. A tag prepares a draft release. Store publication is an independent manual workflow.

## Behavior to preserve

- Use a live tab ID with window and URL revalidation. Never expand a close operation by hostname.
- AI receives previewed metadata only. Treat external output as untrusted text and ignore unknown or repeated IDs.
- Local writes must succeed before a saved page can close. Keep reading-list sync opt-in and secrets in session storage.
- Keep English and Simplified Chinese copy in sync and cover changed behavior with tests.
