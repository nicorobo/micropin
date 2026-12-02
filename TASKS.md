# Micropin milestone record

| Milestone | Owner | Reviewer | Status | Next step |
| --- | --- | --- | --- | --- |
| 1. Foundation | Integration | Media | Verified | Use foundation commit `f9cd9e0` for milestone branches. |
| 2. Upload and persistence | Media | Imports | In progress | Build the local storage, image processing, and pin routes on `milestone/media`. |
| 3. Link import | Imports | Media | In progress | Build provider discovery, approved destination fetching, and temporary previews on `milestone/imports`. |
| 4. Board and detail | Board | Integration | In progress | Build the board and browser checks against fixtures on `milestone/board`. |
| 5. Self-hosted release | Deployment | Board | In progress | Integration is preparing origin checks while the storage adapter and Compose checklist are queued. |

Handoffs record the commit, contract or database changes, exact commands and results, browser evidence where applicable, and remaining checks. Reviewers rerun acceptance checks on the submitted revision before the status becomes Verified.

## Foundation handoff

The foundation commit introduces the shared schemas and fixtures, initial SQLite migration, image storage and import interfaces, and the Bun/Vite build. No previous database version exists. On macOS arm64 with Bun 1.4.5, `bun run check` passed (4 tests), `bun run check:avif` encoded a 160×320 AVIF, and `bun audit` reported no advisories for 93 packages. `docker build -t micropin:foundation .` passed on Linux arm64, including its 160×320 AVIF encode. The board and API feature checks belong to the implementation milestones.

Media independently checked commit `f9cd9e01a3da265b7eec65f934a0f6c5334fe797` on macOS arm64, running `bun run check` (4 tests), `bun run check:avif` (160×320), and `docker build -t micropin:foundation-review .` (Linux arm64, cached image encode). All passed.
