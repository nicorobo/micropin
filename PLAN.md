# Micropin implementation plan

Micropin is a private, self-hosted image board. Start with a working upload-to-grid flow, then add link imports, tag filtering, and deployment. The first release assumes one owner, one running app instance, and local image storage by default, with S3-compatible storage available through configuration.

## First release

The default self-hosted installation uses a single Docker Compose file and one Micropin image. Running `docker compose up -d` starts the board, API, embedded SQLite, and local image storage with a persistent volume. Optional S3-compatible storage connects to an existing service through configuration in the same Compose setup.

- Drop one or more image files anywhere on the board, or use an **Add pin** button with a file picker and URL field. Pasting a URL while the board is focused opens the import preview. Paste and drop behavior preserve normal editing inside text fields.
- Show a preview before saving a link. Preselect an available cover for Spotify and Bandcamp links, a direct image, or a usable `og:image`. For a webpage without a usable `og:image`, show a picker of images from the page, even if other preview metadata exists. Keep the source page attached to the pin. If import fails, let the owner attach an image manually and retain the source link.
- Show pins newest first in a responsive grid of square tiles. Keep the board focused on images, with tag filters and **Add pin** above it. Opening a tile shows the full image at its original aspect ratio and offers a way to view it at the dimensions of the uploaded or downloaded file. The detail view contains the editable note, tags, source link, and delete action.
- Normalize tag names for matching while preserving display labels. Multiple selected tags match pins with **all** of those tags. Keep filter state in the URL and show a clear empty state when a filter has no matches.
- Make the grid, import picker, and detail view usable with a keyboard and on a phone. Restore focus after closing a dialog and preserve unsaved notes or tags when a save fails.

## Architecture and shared contracts

Use React, TypeScript, CSS Modules, and Vite for the web app. Use Bun and Hono for the API and serve the production build from the same origin. Use `bun:sqlite` with numbered SQL migrations, foreign keys, WAL mode, and a stable `(created_at, id)` cursor for pagination. Keep the SQLite database on a local persistent volume in both storage modes. [Bun SQLite](https://bun.com/docs/runtime/sqlite)

Use `web/`, `server/`, and `shared/` in one repository. Keep request and response schemas in `shared/` so the API and the frontend use the same field names, validation rules, and error codes. The frontend can build against fixtures once the contract is agreed.

| Area | Initial contract |
| --- | --- |
| Pins and tags | `pins` stores note, source URL, timestamps and media reference. `tags` stores a unique normalized name and display label. `pin_tags` joins the two. Update a pin and its tag associations in one transaction. |
| Media | Every image records original dimensions, MIME type, byte size and storage keys for the original and thumbnails. SQLite holds metadata. Image bytes live in the configured storage backend. |
| Board API | `GET /api/pins` supports cursor pagination and tag filters. `POST /api/pins` accepts one file or a selected import candidate and returns the saved pin. `PATCH` and `DELETE /api/pins/:id` edit and remove a pin. `GET /api/tags` lists tag choices. Handle batch drops as separate saves so one failure does not discard the rest. |
| Import API | `POST /api/imports/inspect` returns the source URL, a short-lived import ID, and ranked candidate IDs with same-origin preview URLs. A save sends the import and candidate IDs. Only validated candidates from that inspection can be saved. Expired previews prompt a fresh inspection. |
| Media API | Same-origin routes stream the stored originals and thumbnails. Keep filesystem paths, bucket credentials, and raw upstream errors out of client responses. Return actionable errors for blocked URLs, unsupported images, expired previews, and unavailable artwork. |

### Link imports

1. Detect Spotify album and track URLs, including supported short links. Read the artwork URL from Spotify oEmbed and show the cover with Spotify attribution and a link back. On save, download and validate the cover through the shared import pipeline, retain the downloaded file as the original, and generate the same AVIF thumbnails as for any other pin. Store both in the configured backend and serve them from Micropin. A missing cover leaves the source and manual attachment available. [Spotify oEmbed](https://developer.spotify.com/documentation/embeds/reference/oembed), [Developer Policy](https://developer.spotify.com/policy)
2. For Bandcamp album and track links, prefer release artwork from the public page’s metadata. On track pages, fall back to the parent release’s cover when a release link is available. Confirm extraction with album and track fixtures and live samples. Keep the original Bandcamp link on the pin. [Bandcamp artist guide](https://bandcamp.com/guide), [Terms of Use](https://bandcamp.com/terms_of_use)
3. For other URLs, identify direct images by the response and actual bytes. For HTML, try `og:image` and its alternatives first. If those fail, collect and deduplicate `img`, `picture`, and `srcset` candidates, resolving relative URLs against the fetched page. Rank likely content images above icons and tracking pixels. Bound the number of previews, and show the upload fallback when page markup has no usable images. [Open Graph protocol](https://ogp.me/)

Use one server-side fetch path for pasted links, redirects, metadata and candidate images. Allow only public HTTP(S) destinations. Check the resolved destination on every hop and connect to the verified address. Block loopback, private, link-local and other non-public destinations. Set limits for redirects, time, bytes and concurrent requests. Parse HTML without executing scripts and serve validated image previews from Micropin. Keep outbound storage traffic separate from user-supplied URL fetching.

### Images and storage

Start with JPEG, PNG, WebP and AVIF still images. Verify the bytes and enforce file-size and decoded-pixel limits before processing. Preserve the original privately and use `sharp` to create orientation-correct, aspect-ratio-preserving AVIF thumbnails at up to 320 and 640 pixels on the long edge. Let CSS crop stored thumbnails within square tiles and keep the detail view uncropped. Use responsive image sizes and lazy loading so the board fetches thumbnails and the detail view fetches originals on demand. Verify AVIF encoding in the production container early. [sharp installation](https://sharp.pixelplumbing.com/install/), [sharp output formats](https://sharp.pixelplumbing.com/api-output/)

Put local filesystem and S3 behind the same write, stream and remove interface. Use generated immutable keys, private buckets, and configurable S3 endpoint, region and addressing style. Record pending metadata before writes and publish a pin after its required media exists. Persist deletion and cleanup work in SQLite so interrupted writes and deletes can be reconciled after restart. Reuse a per-save idempotency key on client retries to avoid duplicate pins. [Bun S3 client](https://bun.com/docs/runtime/s3)

## Milestones and ownership

| Milestone | Owner and dependencies | Deliverable and evidence |
| --- | --- | --- |
| 1. Foundation | Integration agent starts here. | Set up the repository, builds, development scripts, CI, initial migration and shared API schemas. Hand off a green baseline, sample API responses, and a successful AVIF encode in the target Linux container. |
| 2. Upload and persistence | Media and data agent starts after 1. Board agent can start in parallel against fixtures. | Connect file uploads, local storage, migrations, pin edits, tags and pagination. Verify original dimensions, thumbnail MIME and sizes, stable filtered pagination, and recovery after an interrupted write or delete. |
| 3. Link import | Import agent starts after 1 and integrates with the media interface from 2. | Deliver the safe fetcher, provider adapters, candidate previews and import API. Verify direct images, Spotify and Bandcamp album and track artwork, Open Graph, and the no-Open-Graph picker. Verify Spotify saves persist the downloaded original and AVIF thumbnails through the shared media path. Use deterministic fixtures in CI and record separate live provider smoke checks. |
| 4. Board and detail view | Board agent starts after 1 and integrates against 2 and 3. | Deliver file drop, paste, candidate selection, square grid, original view, note editing and tag filters. Verify the connected flows in a browser at desktop and mobile widths, including keyboard operation, failed saves, and filtering across pages. |
| 5. Self-hosted release | Deployment agent can start S3 and container work after the storage interface lands. Integration agent runs the release check after 2–4. | Provide one Micropin image and a standalone Compose file that starts the full default installation with `docker compose up -d`. Document configuration and recovery for both storage modes. Publish the default port on loopback. For remote access, document an authenticated HTTPS reverse proxy that protects the board, API and media together. Check the request origin on writes. Verify both storage adapters, using a real S3-compatible test service, and restore a backup of SQLite plus its matching image files or bucket objects into a fresh instance. |

## Agent progress, handoffs, and review

- **Start.** The integration agent assigns one owner and one reviewer to each milestone and records its dependencies and acceptance checks in a task. The owner posts `In progress` with their branch, the area they own, and the contract they depend on. Use separate branches or worktrees for overlapping work. The integration agent coordinates changes to shared schemas, migrations and dependency files before other agents build on them.
- **Report progress.** Keep one update on the task at each state change. Use `Ready`, `In progress`, `Blocked`, `Ready for review`, or `Verified`. An update gives the last completed step, the next step, and any blocker with the person or decision needed to resolve it. A contract change includes an updated example and a direct handoff to every affected owner.
- **Hand off.** A `Ready for review` update includes the branch or PR and commit, what changed, API or migration changes, exact verification commands and results, browser evidence for UI work, and outstanding checks with owners. For the next agent, include the relevant file paths, configuration and sample data needed to start. Include any upgrade or recovery implications. Keep decisions that change the plan in the repository so they survive a chat handoff.
- **Verify independently.** The reviewer checks out the submitted commit, reruns the relevant commands, and exercises the happy path and the milestone’s failure cases. They record the commit, environment and result. Only mark `Verified` once the acceptance checks pass. The integration agent resolves shared-contract conflicts and repeats the release checks on the merged commit.

## Release verification

- CI must pass formatting and type checks, `bun test` for database, storage, image and import behavior, the production build, and Playwright scenarios for the complete board flows. Use fixtures for remote content and cover rejected destinations, unsafe redirects, corrupt images, expired candidates and storage failures.
- On a clean Compose install, drop a portrait image, save Spotify and Bandcamp album and track links, and choose a candidate from a page without `og:image`. Edit a note, filter by multiple tags, reopen the original, and follow the source. Restart and confirm the board persists. Repeat the storage and restore smoke checks for local and S3 modes.
- Inspect browser network requests on a populated board. Confirm that scrolling requests paginated results and appropriately sized AVIF thumbnails, that off-screen images are lazy loaded, and that originals load when opened. Make the Spotify fixture unavailable after saving, then reload the board and open the saved artwork. Check that Micropin serves the AVIF and original, and that the source link still points to Spotify.
