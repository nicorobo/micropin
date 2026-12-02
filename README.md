# Micropin

Micropin is a private, self-hosted image board for one person. Drop in images or paste links, then organize your pins with notes and tags. Micropin keeps the original images and serves its own thumbnails.

## Run on a homeserver

Use Docker Engine 28 or newer with Docker Compose. Older versions can expose loopback ports to other devices on the same network. [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/)

Copy or clone the repository to your server and run this from the project folder:

```sh
docker compose up --build --pull never --wait
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) on the server. From your own computer, forward the port over SSH and open the same address:

```sh
ssh -N -L 127.0.0.1:3000:127.0.0.1:3000 user@homeserver
```

The `micropin-data` volume stores the board's SQLite database and, by default, its images. Copy [`.env.example`](.env.example) to `.env` if you want to change settings such as `MICROPIN_PORT`. If startup fails, check `docker compose logs micropin`.

If you have a registry image, you can deploy with just [`compose.yaml`](compose.yaml). Set `MICROPIN_IMAGE` in `.env` to its full versioned tag and run `docker compose up --no-build --wait`.

### Access by domain

Micropin has no built-in login. Keep its port bound to loopback and put an authenticated HTTPS reverse proxy in front of the entire site, including the API and images. Set `PUBLIC_ORIGIN=https://pins.example.com` in `.env`, then run `docker compose up --wait`. The proxy must preserve the browser's `Host` header and allow request bodies of at least 21 MiB.

For example, with Caddy on the same host, generate a hash with `caddy hash-password` and use a site block like this:

```caddy
pins.example.com {
    basic_auth {
        owner REPLACE_WITH_PASSWORD_HASH
    }
    reverse_proxy 127.0.0.1:3000
}
```

### Optional S3 storage

Set `STORAGE_DRIVER=s3` in `.env` and fill in the S3 settings from [`.env.example`](.env.example). Use a private bucket and credentials that can put, get, and delete its objects. Set `S3_ENDPOINT` for a custom provider or leave it unset for AWS. For a custom endpoint using `S3_ADDRESSING_STYLE=virtual`, include the bucket in the endpoint hostname.

SQLite stays in the Compose volume. If you switch storage backends, stop Micropin and copy all media to the new backend with the same object keys before restarting.

## Back up, restore, and upgrade

Stop Micropin and archive the entire volume. If you use S3, also snapshot or copy the matching bucket contents before restarting.

```sh
docker compose stop micropin
docker compose run --rm --no-deps -T --entrypoint tar micropin -C /data -cf - . > ../micropin-data.tar
docker compose up --wait
```

Keep the archive private and save your `.env` separately. To move a board from a local Bun install, stop it and run `tar -C data -cf ../micropin-data.tar .`. Use your configured `DATA_DIR` if you changed it.

On the target server, run `docker compose build` for a source checkout or `docker compose pull` for a registry image. Restore into a fresh volume:

```sh
docker compose run --rm --no-deps -T --entrypoint tar micropin -C /data -xf - < ../micropin-data.tar
docker compose up --wait
```

To test a restore alongside the original, use `docker compose -p micropin-restored` and set `MICROPIN_PORT=3001` for both commands.

For S3, restore the matching objects into a private destination bucket with their original keys and configure it before starting the restored board. Open the board and check that your pins, notes, tags, and original images are there.

To upgrade, back up first and keep the same Compose project name and volume. Check out the new version and rerun the source startup command, or update `MICROPIN_IMAGE` and rerun the registry startup command.

## Develop

Use Bun 1.4.5. Run `bun install --frozen-lockfile`, then `bun run dev` and open [http://localhost:5173](http://localhost:5173).

- `bun run check` checks formatting, types, tests, and the production build.
- `bunx playwright install chromium` prepares the browser for `bun run test:e2e`.
- After `docker compose build`, `bun scripts/smoke-compose.ts local` verifies a fresh install, restart, and restore. Use `s3` in place of `local` to test with RustFS and the AWS CLI.
