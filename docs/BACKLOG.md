# Backlog

Reported issues waiting to be fixed. Move an item out once it is fixed and tested.

| Reported | Issue | Notes |
|---|---|---|
| — | Nothing open. | |

## Fixed

| Fixed | Issue | How |
|---|---|---|
| 18 Nov 2026 | The API image (and so the on-premise package) carried the web app's packages and every database engine. | The API image now installs only the API's production packages and only the PostgreSQL query engine. The Prisma command-line tool stays for migrations; replacing it would save another ~160 MB but changes how every installation upgrades, so it is left for later. |
| 18 Nov 2026 | Some integration tests failed depending on the time of day or when run twice on the same database. | The tenancy and daily canvas tests now pick the seeded team's own day and any of its entries instead of whichever row came first; the suite passes twice in a row without a reset. |
| 18 Nov 2026 | On short windows the Settings menu ran past the dark sidebar, so Plan & billing and Data & deletion overlapped the page. Plan & billing gave no way to set a plan or invoice. | The Settings sidebar now scrolls on its own and is more compact on short screens. Plan & billing is read-only for customers by design; provider administrators now see a note and an Open provider console button there, where plans, paid-until dates and invoices are set. |
| 18 Nov 2026 | Images and files in Tag whiteboard posts were listed under the post. | The whiteboard now uses the same editor as entries: images and files go where the cursor is. The post is saved first, the files upload, then the author places them (allowed only for the author, within 15 minutes). |
| 18 Nov 2026 | PDF reports could not show Arabic text. | PDFs now embed Noto Sans Arabic, pick a font per word, and lay Arabic text right to left. Characters still missing from both fonts show as "?" with a note pointing to the Excel export. |
| 18 Nov 2026 | Adding a Tag did nothing. | The server refused names with capitals, spaces or "#" and the app hid the error; names are now tidied ("#Network Issues" → `network-issues`), errors are shown, and the browser pop-up was replaced by an inline form. |
| 18 Nov 2026 | Images and files in an entry went to the bottom. | They are now placed at the cursor (paste, drop, or the image and paperclip buttons) and saved as part of the entry's text. |
