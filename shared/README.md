# API contract

All URLs are relative to the Micropin origin. JSON responses use the shapes in [api.ts](./api.ts) and [fixtures.ts](./fixtures.ts).

| Request                                                         | Result                                                                                                                                                                                                                  |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/pins?limit=24&tag=album%20art&tag=portrait&cursor=…`  | 200 with `{ pins, nextCursor }`. Repeat `tag` for an AND filter. Omit `cursor` for the first page and reuse the same filters on subsequent pages.                                                                       |
| `GET /api/tags`                                                 | 200 with `{ tags, totalPins }`. Each tag has a normalized `name`, a display `label`, and a `pinCount`. `totalPins` includes all saved pins, including untagged pins.                                                    |
| `POST /api/pins` with multipart `file` and optional `sourceUrl` | 201 with the pin. Send a UUID in `Idempotency-Key`. Keep the same key and body when retrying a save. A successful replay returns 200 with the pin.                                                                      |
| `POST /api/pins` with JSON `{ importId, candidateId }`          | Same save and replay behavior. The saved pin inherits the source and provider from the inspection.                                                                                                                      |
| `PATCH /api/pins/:id` with JSON `{ note?, tags?, tagChanges? }` | 200 with the updated pin. `tags` replaces all associations, and an empty array clears them. `tagChanges` takes `{ add, remove }` arrays of labels to add and normalized names to remove. Use one tag field per request. |
| `POST /api/pins/bulk-tag` with JSON `{ pinIds, label }`         | 200 with `{ results }` for the unique target IDs. Each result includes a `status` and the current `pin` for `added`, `already_tagged`, and `at_limit`. A `missing` result includes the `id`.                            |
| `DELETE /api/pins/:id`                                          | 204.                                                                                                                                                                                                                    |
| `POST /api/imports/inspect` with JSON `{ url }`                 | 200 with `{ importId, expiresAt, sourceUrl, provider, title, candidates, selectedCandidateId }`. Candidate order reflects rank. A null selection displays a picker. An empty list displays manual attachment.           |
| `GET /api/imports/:importId/candidates/:candidateId`            | Validated temporary image served from Micropin.                                                                                                                                                                         |
| `GET /api/media/:pinId/:variant`                                | Stored image. Variant is `original`, `320`, or `640`. Thumbnail size identifies the upper bound for the longest edge.                                                                                                   |

Failures use `{ error: { code, message } }`. An expired inspection returns `410 import_expired`. The owner can retry inspection using the original URL or attach an image while preserving the source link. A failed storage operation returns `503 storage_unavailable`. Unknown pins return `404 not_found`. Reusing a save key with different input or after deleting its pin returns `409 idempotency_conflict`. Width and height reflect displayed orientation.

## Development

- `bun install --frozen-lockfile` installs the locked dependencies.
- `bun run dev` runs the UI on port 5173 and the API on port 3000.
- `bun run check` runs formatting, TypeScript, unit and integration tests, and the production build.
- `bun run check:avif` checks the installed image encoder.
- `docker build -t micropin:dev .` also runs the encoder check in the Linux runtime image.
- `bun run test:e2e` runs the browser acceptance suite once the board is connected.
