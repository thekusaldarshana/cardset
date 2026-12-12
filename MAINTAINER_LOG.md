# Maintainer log

## 2026-12-13: cloud delete + token persistence (SIGNIFICANT)
- **What:** uploads now save the delete token (cardset.json + ~/.config/cardset/creations.json, 0600, never in shareable files); `cardset delete` removes an online copy.
- **Why:** the server shows the token once and keeps only a hash; without local storage nobody could remove their own link. A per-user registry means deleting works from any folder.
- **How it connects:** talks to the OpenDX cloud API (`src/cloud.mjs`); requests are built from a validated 12-char id only. Consequence: anyone with the token can delete; deletes are irreversible.
- **Restatement:** (pending: owner to add in their own words)
