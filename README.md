# Micropin

Micropin is a private image board for one owner. Drop images onto the board or paste links to collect artwork, then add notes and tags. Uploaded originals and saved link artwork are served from your Micropin storage.

## Run with Docker Compose

Keep [compose.yaml](./compose.yaml) on your host. Use a Micropin image for your CPU architecture. With a registry image, set `MICROPIN_IMAGE` to its full tag in the Compose directory's `.env` file. From a source checkout you can build the default tag once:

```sh
docker build -t micropin:local .
```

Then start Micropin:

```sh
docker compose up -d
```

Open [Micropin](http://127.0.0.1:3000). One container serves the board, API, and images. The Compose volume `micropin-data` holds SQLite and local images. Keep that volume between upgrades. Set `MICROPIN_PORT` to change the loopback port.

### Remote access

Keep the Compose port on loopback. To reach Micropin remotely, run an authenticated HTTPS reverse proxy on the host. Configure the proxy to require authentication across the entire site, preserve the request `Host`, and permit uploads of at least 21 MiB. Set `PUBLIC_ORIGIN` in `.env` to the exact browser origin, such as `https://pins.example.com`. The app checks the incoming host and requires a matching origin for writes. CLI clients can pass `-H 'Origin: http://127.0.0.1:3000'` for a default local installation.

For example, with Caddy running on the same host, generate a password hash with `caddy hash-password` and substitute the name and hash in this site block:

```caddy
pins.example.com {
    basic_auth {
        owner REPLACE_WITH_PASSWORD_HASH
    }
    reverse_proxy 127.0.0.1:3000
}
```

### S3-compatible storage

Create a private bucket and give Micropin credentials with permission to put, get, and delete its objects. Set these variables in `.env` and recreate the app with `docker compose up -d`:

| Variable                                   | Value                                                                                                    |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `STORAGE_DRIVER`                           | `s3`                                                                                                     |
| `S3_BUCKET`                                | Private bucket name                                                                                      |
| `S3_REGION`                                | Bucket region, for example `us-east-1`                                                                   |
| `S3_ENDPOINT`                              | Custom endpoint reachable from the container. AWS can infer the endpoint from the region.                |
| `S3_ADDRESSING_STYLE`                      | `path` (default) or `virtual`. For a custom virtual-hosted endpoint, include the bucket in the hostname. |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Bucket credentials                                                                                       |
| `S3_SESSION_TOKEN`                         | Session token when the credentials require one                                                           |

SQLite stays in the local Compose volume. Use the same backend configuration across container replacements. To move existing media to another backend, stop Micropin and copy every media object with its original key before starting with the new configuration.

## Backup and recovery

Stop Micropin so the database and images capture the same point in time. Archive its whole persistent volume, then start it again once the backup is complete:

```sh
docker compose stop micropin
docker compose run --rm --no-deps -T --entrypoint tar micropin -C /data -cf - . > micropin-data.tar
docker compose up -d
```

For S3, also make a complete snapshot or copy of the bucket objects before starting the app again. For example, with separate backup credentials and the AWS CLI, `aws s3 sync s3://YOUR-BUCKET ./micropin-objects` makes a file copy. For custom endpoints, pass `--endpoint-url`. Use an empty backup directory for each snapshot.

To restore into a fresh volume, use a new Compose project name and an available port. In S3 mode, copy the matching objects into a private destination bucket with the same object keys and configure its credentials before startup.

```sh
MICROPIN_PORT=3001 docker compose -p micropin-restored run --rm --no-deps -T --entrypoint tar micropin -C /data -xf - < micropin-data.tar
MICROPIN_PORT=3001 docker compose -p micropin-restored up -d
```

Open the restored board, check the latest notes and tags, and open an original from an existing pin. Keep the archived data until you verify the restore.

## Spotify artwork

Micropin retains the downloaded artwork and a link to its source. Spotify’s Developer Terms limit local cover-art caching to temporary use. Confirm permission for durable storage before distributing this integration. [Spotify Developer Terms, Section IV](https://developer.spotify.com/terms#iv-restrictions)

## Development and verification

Use Bun 1.4.5. Run `bun install --frozen-lockfile`, then `bun run dev` to serve the development UI at [localhost:5173](http://localhost:5173).

- `bun run check` runs formatting, TypeScript, unit and integration tests, and the production build.
- `bunx playwright install chromium` installs the browser for `bun run test:e2e`.
- `docker build -t micropin:local .` verifies AVIF encoding in the runtime image.
- `bun scripts/smoke-compose.ts local` verifies a fresh Compose install, restart, backup, and restore.
- `bun scripts/smoke-compose.ts s3` runs the same checks against a temporary RustFS service and separate buckets. It requires the AWS CLI.
- `bun scripts/check-s3.ts` verifies write, stream, and delete in a configured S3 test bucket.
- `bun scripts/check-providers.ts` runs live Spotify and Bandcamp checks. To save and remove live samples in an isolated Compose install, run `bun scripts/smoke-compose.ts local --live-imports`. CI uses deterministic provider fixtures.
