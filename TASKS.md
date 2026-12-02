# Micropin milestone record

| Milestone | Owner | Reviewer | Status | Next step |
| --- | --- | --- | --- | --- |
| 1. Foundation | Integration | Media | Verified | Use the shared schemas and fixtures for API changes. |
| 2. Upload and persistence | Media | Imports | Verified | Keep migration 002 with the pin save and cleanup code. |
| 3. Link import | Imports | Media | Verified | Run the live provider smoke separately when changing adapters. |
| 4. Board and detail | Board | Integration | Verified | Rerun desktop and phone checks when changing the grid or dialogs. |
| 5. Self-hosted release | Integration | Board | Verified | Use the built image locally or supply a registry image for installation elsewhere. |

## Foundation

Integration handed off `f9cd9e01a3da265b7eec65f934a0f6c5334fe797` with `shared/api.ts`, sample responses in `shared/fixtures.ts`, the SQLite bootstrap migration, and the initial Docker image. On macOS arm64 with Bun 1.4.5, Media independently reran `bun run check` (4 tests), `bun run check:avif` (160×320), and `docker build -t micropin:foundation-review .`. Running `docker run --rm micropin:foundation-review bun run check:avif` in that Linux arm64 image also encoded 160×320 AVIF (297 bytes).

## Upload and persistence

Media handed off branch `milestone/media` at `b0e5b997de998c8eab35d56add550ed21d021e01`. Pin and tag response shapes follow the foundation. Integration added migration `002_retired_save_keys.sql` for completed-delete tombstones and expanded the tag filter field to cover normalized forms of valid display labels. Interrupted writes and deletes remain in SQLite for retries after a restart.

Media ran `bun test server/media` (7 tests, 92 assertions), `bun run check` (11 tests on the media branch with migration 002), and `bun run check:avif`. Imports reran `bun test server/media` (7 tests, 92 assertions), `bun run check` (27 tests), and `bun run check:avif` in a clean detached checkout of `7d59d7a547b98ec6fd4aa9a3bf59c4d3a7d7bcea` on macOS arm64 with Bun 1.4.5. Tests cover exact original bytes, AVIF media type and orientation, still-image validation, stable tag-filtered pagination, atomic edits, simultaneous retries, and persistence across interrupted writes and deletes.

## Link import

Imports handed off branch `milestone/imports` at `a1415eea433301979f0b63c5a061c0e8236c18f3` and follow-up `6b7edc90d2020e6a31f97a500e458727df08951a`. There were no schema or migration changes. Media reran `bun test server/imports` (13 tests, 99 assertions) and `bun run check` (17 tests on the import branch) at the final tip on macOS arm64 with Bun 1.4.5. The tests cover destination validation on redirects, timeout and size bounds, provider and Open Graph priority, the page picker, candidate ownership, and expiry.

`bun scripts/check-providers.ts` passed live Spotify album, track, and short link checks and live Bandcamp album and track checks. Imports independently saved synthetic Spotify album and track pins against the merged API, disabled upstream fetching, and reopened SQLite. Both source links, exact downloaded originals and both AVIF sizes loaded from Micropin with zero further upstream requests. The connected browser suite repeats the provider outage check.

## Board and detail

Board handed off branch `milestone/board` at `e7d563b839acc9941abece407d1bc5f6ce4ae454` and browser-only follow-up `f9396f6cadbf0d19df827680fa0ec0e25f09a8a5`. The board uses the existing schemas and migration. The branch owner ran `bun run check` (7 tests on the board branch) and `bun run test:e2e --workers=2` (7 Playwright tests). Integration independently ran `bun run test:e2e` (7 fixture tests and 2 connected tests) on macOS arm64 with Chromium. Coverage includes multiple-file retry, expiry and reinspection, manual attachment with the source intact, note and tag drafts, keyboard dialog focus, phone interaction, and actual API pagination and media requests. The fixture checks confirm a far-off thumbnail is deferred until scrolling. The connected checks confirm an original is requested when its pin opens.

Browser evidence from the merged run is under `test-results/` and can be regenerated with `bun run test:e2e`.

- [Desktop board](test-results/board-fixture.pw.ts-captur-524ac--at-their-normal-dimensions/desktop-board.png) and [desktop detail](test-results/board-fixture.pw.ts-captur-524ac--at-their-normal-dimensions/desktop-detail.png)
- [Phone board](test-results/board-fixture.pw.ts-on-a-p-2a460--supports-editing-in-detail/mobile-board.png) and [phone detail](test-results/board-fixture.pw.ts-on-a-p-2a460--supports-editing-in-detail/mobile-detail.png)
- [Saved Spotify original with its provider offline](test-results/connected/connected.pw.ts-uploads-ed-039b6-er-artwork-through-Micropin/saved-spotify-original.png) and [connected phone pagination](test-results/connected/connected.pw.ts-on-a-phone-5d877--originals-only-when-opened/phone-paginated-board.png)

## Self-hosted release

Integration handed off `milestone/deployment` at `790fd34`, and the merged release checks at `d1d943c` and `c621fe4`. The build portability fix is `f914930`. Compose references a single Micropin image and uses a loopback port and a local SQLite volume in both storage modes. S3 storage uses a configured private bucket. Upgrades and restores must keep SQLite and its matching objects together.

Board independently ran `bun run check` (27 tests) and `docker build -t micropin:board-deployment-review .` (Linux arm64 AVIF encode). Against that image, the following passed in fresh Compose environments with uploads, byte-for-byte originals, AVIF, restart, backup, fresh restore, notes and tags, and deletion:

- `MICROPIN_IMAGE=micropin:board-deployment-review MICROPIN_SMOKE_PORT=19531 bun scripts/smoke-compose.ts local`
- `MICROPIN_IMAGE=micropin:board-deployment-review MICROPIN_SMOKE_PORT=19535 MICROPIN_SMOKE_S3_PORT=19537 bun scripts/smoke-compose.ts s3`

Board also independently ran `docker build --no-cache --platform linux/amd64 -t micropin:board-amd64-review .` (119 Vite modules and a Linux amd64 image), then `docker run --rm --platform linux/amd64 micropin:board-amd64-review bun run check:avif` (160×320, 297 bytes).

## Merged release checks

The merged application passed `bun run check` (27 tests, 215 assertions, formatting, TypeScript, and production build), `bun run test:e2e` (9 browser tests), `bun run check:avif`, and `bun audit` (93 packages, no reported advisories). `docker build -t micropin:local .` and `docker build --platform linux/amd64 -t micropin:verify-amd64 .` both passed.

- `bun scripts/smoke-compose.ts local --live-imports` passed against the Linux arm64 image.
- `MICROPIN_SMOKE_PORT=19435 MICROPIN_SMOKE_S3_PORT=19437 bun scripts/smoke-compose.ts s3 --live-imports` passed against RustFS on Linux arm64 and restored into a separate bucket.
- Both live smoke runs saved Spotify albums, tracks, and a short link, Bandcamp albums and tracks, and a candidate chosen from a page without Open Graph artwork. They checked the retained source URL and original and AVIF downloads before removing the temporary samples.
- `MICROPIN_IMAGE=micropin:verify-amd64 MICROPIN_SMOKE_PORT=19441 bun scripts/smoke-compose.ts local` passed against the Linux amd64 image.

The documented `bun run dev` entry point also passed an upload through the Vite proxy at port 5173. The API returned the saved portrait at 120×244 and streamed its AVIF thumbnail through that same origin.

CI is configured for those checks with deterministic fixtures. The project has a locally built image and no configured registry destination. Spotify’s Developer Terms restrict indefinite retention and limit cover-art caching to temporary use. See [Spotify Developer Terms, Section IV.3](https://developer.spotify.com/terms).
