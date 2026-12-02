# Micropin milestone record

| Milestone | Owner | Reviewer | Status | Next step |
| --- | --- | --- | --- | --- |
| 1. Foundation | Integration | Media | Ready for review | Independently rerun the repository and Linux AVIF checks. |
| 2. Upload and persistence | Media | Imports | Ready | Implement local storage, image processing, and pin routes against the foundation migration. |
| 3. Link import | Imports | Media | Ready | Implement outbound fetching, provider discovery and temporary previews. |
| 4. Board and detail | Board | Integration | Ready | Build against shared fixtures, then exercise the connected upload and import flows. |
| 5. Self-hosted release | Deployment | Board | Ready | Bring up the single-image Compose setup and verify local and S3 persistence and restore. |

Handoffs record the commit, contract or database changes, exact commands and results, browser evidence where applicable, and remaining checks. Reviewers rerun acceptance checks on the submitted revision before the status becomes Verified.

## Foundation handoff

The foundation commit introduces the shared schemas and fixtures, initial SQLite migration, image storage and import interfaces, and the Bun/Vite build. No previous database version exists. On macOS arm64 with Bun 1.4.5, `bun run check` passed (4 tests), `bun run check:avif` encoded a 160×320 AVIF, and `bun audit` reported no advisories for 93 packages. `docker build -t micropin:foundation .` passed on Linux arm64, including its 160×320 AVIF encode. The board and API feature checks belong to the implementation milestones.
