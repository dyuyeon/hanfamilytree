# 가족 관계도 스튜디오 (Han Family Tree) — Agent Guide

## Project Map (Zero-Build Vanilla ES Modules + Cloudflare Workers/D1 PWA)
- `index.html`, `styles.css` — 3-screen responsive PWA UI: Landing (`#screen-landing`), Dashboard (`#screen-dashboard`), Studio (`#app-shell`: Edit/View modes, Unknown People tab, Data Table).
- `src/model.js` — `FamilyTreeStore` relational model (`id, name, gender, isDeceased, birthYear, deathYear, spouseIds, parentIds, siblingOrder, note, photoDataUrl`). Blank `name` (`""`) is valid and marks unknown people.
- `src/layout.js` — `computeFamilyLayout`, `buildMainViewPeople`, `buildClanSubgraph`, `hasNatalFamily`, `getSurname`, `getClanLabel`. Married-in spouses only split into separate clan cards/house buttons when `hasNatalFamily` is true.
- `src/kinship.js` — `computeKinshipMap` (returns `{ title, chon, alt }`, infers co-parent if only 1 parent listed) & `buildUnknownPersonClue`.
- `src/renderer.js` — Interactive SVG graph (pan, wheel zoom, 2-finger pinch zoom, marquee block select, male=blue square, female=pink circle, deceased=gray+故, blank name=amber `?` badge, 2-line kinship pill+text, spouse house/lock button, PNG export).
- `src/csv.js` — RFC 4180 UTF-8 BOM CSV export/import.
- `src/backend.js`, `src/config.js` — Auto-detects `CloudflareApiBackend` (`/api/health`), `SupabaseBackend`, or `LocalDemoBackend`.
- `src/app.js` — Main controller (default View Mode on Dashboard entry, modal flows, PWA SW registration).
- `worker/index.js`, `wrangler.jsonc`, `d1/schema.sql` — Cloudflare Worker API + Static Assets + private D1 SQLite storage (unique tree UUIDs, `HttpOnly` session cookies, Kakao OAuth ready).
- `server.mjs` — Zero-dependency local dev server (`node server.mjs` -> `http://127.0.0.1:8765`).
- `manifest.webmanifest`, `sw.js`, `icons/` — PWA assets.

## Token-Saving Working Rules
1. **Targeted Reads**: Read only needed line ranges (never read all of `src/app.js` or `styles.css` when editing a specific feature).
2. **Minimal Verification**: Run fast Node one-liners for logic changes (`model.js`, `layout.js`, `kinship.js`, `csv.js`). Only launch the `browser` subagent when visual/DOM interaction actually changed or user requests browser verification.
3. **Concise Replies**: Answer concisely in Korean with file links; avoid repeating code or long recaps.
4. **Cache Busting**: Bump `?v=N` on `styles.css` / `src/app.js` in `index.html` when changing frontend assets.
