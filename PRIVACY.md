# TabFlow 3.0 privacy notice

TabFlow is a browser extension with no developer-operated backend, analytics or advertising. The dashboard uses bundled icons, site icons from Chrome, local letter tiles and system fonts. It does not fetch page bodies, access browsing history or read your Chrome bookmarks.

## Permissions and local records

- **tabs** lets the dashboard read open tab URLs, titles, IDs, window and tab status, focus pages, open links and close selected instances. The toolbar badge counts eligible web pages. Incognito is disabled.
- **favicon** displays site icons using Chrome’s internal favicon service. TabFlow does not send URLs to a third-party icon service.
- **tabGroups** allows TabFlow to name a native group you create.
- **storage** holds preferences, grouping rules, mission membership, reading records and workspace snapshots. Saving a page, grouping or making a workspace can store its complete URL and title. The records may include private query strings. Settings also hold the configured model and endpoint.
- **Optional host access** is requested for the selected provider when you test or send a request. Chrome grants access by host, potentially across paths and ports. Revoke it in Data & privacy or Chrome's extension controls.

Local data persists until edited, replaced, deleted or the extension is removed. Use the workspace menu, reading list and archive to remove individual records. Data & privacy clears mission assignments and the session key. The local JSON backup contains the reading list and workspaces. It excludes provider credentials. Exported files are controlled by you.

## Optional transfers

**Chrome Sync.** When enabled in TabFlow, saved-page titles, full URLs, dates, IDs and read state are written to Chrome sync storage. Browser account settings govern cross-device transfer. A deletion marker with an ID and timestamp can remain to keep an old device from reintroducing a link. Turning off sync stops future uploads from that installation. To remove a synced page, delete it with sync enabled. Sync capacity and availability depend on Chrome.

**Migration.** During upgrade, TabFlow reads legacy sync data to migrate compatible links and grouping preferences. A 2.0 key may still be present in old Chrome sync data. It is not reused for requests. Review all devices before removing legacy data under Data & privacy.

**AI.** Test connection submits a synthetic example. Explicitly sending an organization or split request shares the checked sites, shortened titles, temporary item numbers, language and AI preferences with your chosen endpoint along with the model name and grouping instructions. The URL field is reduced to the hostname. Sensitive text can remain in titles, hostnames and your preferences. Review the preview and exclude private sites. The provider sees network metadata and the authorization key if supplied. Your provider controls retention, pricing and model processing. TabFlow does not use these records for training. Session credentials are associated with the selected endpoint and cleared when the extension session ends. Changing the endpoint clears the old key on save.

Opening or restoring links contacts their websites as ordinary browsing. A local-only setup requires disabling reading-list sync and using local rules or a locally hosted, offline model. Other Chrome features run separately.

For questions, [contact the maintainer through GitHub](https://github.com/Kimberly-Huang/Tabflow/issues). Do not post private URLs, credentials or backup files in public issues.
