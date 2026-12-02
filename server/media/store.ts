import type { Database, SQLQueryBindings } from "bun:sqlite";
import {
  idempotencyKeySchema,
  MAX_PIN_TAGS,
  normalizeTag,
  type BulkTagResponse,
  type Pin,
  type PinPage,
  type PinUpdate,
  type Provider,
  type Tag,
  type TagWithCount,
} from "../../shared/api";
import { ApiFailure } from "../contracts";
import type { PreparedImage } from "./image";

export interface PinRow {
  id: string;
  media_id: string;
  source_url: string | null;
  provider: Provider | null;
  note: string;
  created_at: string;
  updated_at: string;
  status: "pending" | "ready" | "deleting";
  idempotency_key: string;
  request_hash: string;
  width: number;
  height: number;
  mime: Pin["media"]["original"]["mime"];
  bytes: number;
  original_key: string;
  thumbnail_320_key: string;
  thumbnail_320_width: number;
  thumbnail_320_height: number;
  thumbnail_640_key: string;
  thumbnail_640_width: number;
  thumbnail_640_height: number;
  tags_json: string;
}

interface PinSource {
  sourceUrl: string | null;
  provider: Provider | null;
}

const selectPins = `
  SELECT pins.*, media.width, media.height, media.mime, media.bytes,
    media.original_key, media.thumbnail_320_key, media.thumbnail_320_width,
    media.thumbnail_320_height, media.thumbnail_640_key,
    media.thumbnail_640_width, media.thumbnail_640_height,
    (SELECT json_group_array(json_object('name', name, 'label', label))
      FROM (SELECT tags.name, tags.label
        FROM pin_tags JOIN tags ON tags.name = pin_tags.tag_name
        WHERE pin_tags.pin_id = pins.id ORDER BY tags.name)) AS tags_json
  FROM pins JOIN media ON media.id = pins.media_id
`;

function cursorFor(pin: PinRow) {
  return Buffer.from(JSON.stringify([pin.created_at, pin.id])).toString(
    "base64url",
  );
}

function parseCursor(cursor: string): [string, string] {
  try {
    const bytes = Buffer.from(cursor, "base64url");
    if (bytes.toString("base64url") !== cursor) throw new Error();
    const value: unknown = JSON.parse(bytes.toString("utf8"));
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === "string" &&
      new Date(value[0]).toISOString() === value[0] &&
      idempotencyKeySchema.safeParse(value[1]).success
    ) {
      return [value[0], value[1]];
    }
  } catch {
    // All malformed cursors get the same action and response.
  }
  throw new ApiFailure(400, "invalid_cursor", "Reload the board to continue.");
}

export function toPin(row: PinRow): Pin {
  const path = `/api/media/${row.id}`;
  return {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    sourceUrl: row.source_url,
    provider: row.provider,
    note: row.note,
    tags: JSON.parse(row.tags_json),
    media: {
      original: {
        url: `${path}/original`,
        width: row.width,
        height: row.height,
        mime: row.mime,
        bytes: row.bytes,
      },
      thumbnails: [
        {
          url: `${path}/320`,
          width: row.thumbnail_320_width,
          height: row.thumbnail_320_height,
          size: 320,
          mime: "image/avif",
        },
        {
          url: `${path}/640`,
          width: row.thumbnail_640_width,
          height: row.thumbnail_640_height,
          size: 640,
          mime: "image/avif",
        },
      ],
    },
  };
}

export class PinStore {
  constructor(private readonly db: Database) {}

  byId(id: string) {
    return this.db
      .query<PinRow, [string]>(`${selectPins} WHERE pins.id = ?`)
      .get(id);
  }

  byKey(key: string) {
    return this.db
      .query<PinRow, [string]>(`${selectPins} WHERE pins.idempotency_key = ?`)
      .get(key);
  }

  hasRetiredKey(key: string) {
    return (
      this.db
        .query("SELECT 1 FROM retired_save_keys WHERE idempotency_key = ?")
        .get(key) !== null
    );
  }

  list(limit: number, cursor: string | undefined, tags: string[]): PinPage {
    const matchedTags = [...new Set(tags.map(normalizeTag))];
    const where = ["pins.status = 'ready'"];
    const bindings: SQLQueryBindings[] = [];
    if (cursor) {
      where.push("(pins.created_at, pins.id) < (?, ?)");
      bindings.push(...parseCursor(cursor));
    }
    if (matchedTags.length) {
      const placeholders = matchedTags.map(() => "?").join(", ");
      where.push(`(SELECT count(*) FROM pin_tags
        WHERE pin_tags.pin_id = pins.id AND tag_name IN (${placeholders})) = ?`);
      bindings.push(...matchedTags, matchedTags.length);
    }
    bindings.push(limit + 1);
    const rows = this.db
      .query<PinRow, SQLQueryBindings[]>(
        `
      ${selectPins} WHERE ${where.join(" AND ")}
      ORDER BY pins.created_at DESC, pins.id DESC LIMIT ?
    `,
      )
      .all(...bindings);
    const page = rows.slice(0, limit);
    return {
      pins: page.map(toPin),
      nextCursor:
        rows.length > limit ? cursorFor(page[page.length - 1]!) : null,
    };
  }

  listTags() {
    return this.db.transaction(() => {
      const tags = this.db
        .query<TagWithCount, []>(
          `
          SELECT tags.name, tags.label, count(*) AS pinCount
          FROM tags
          JOIN pin_tags ON pin_tags.tag_name = tags.name
          JOIN pins ON pins.id = pin_tags.pin_id AND pins.status = 'ready'
          GROUP BY tags.name, tags.label
          ORDER BY tags.name
        `,
        )
        .all();
      const { totalPins } = this.db
        .query<{ totalPins: number }, []>(
          "SELECT count(*) AS totalPins FROM pins WHERE status = 'ready'",
        )
        .get()!;
      return { tags, totalPins };
    })();
  }

  reserve(
    id: string,
    key: string,
    hash: string,
    image: PreparedImage,
    source: PinSource,
  ) {
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.run(
        `
        INSERT INTO media (id, width, height, mime, bytes, original_key,
          thumbnail_320_key, thumbnail_320_width, thumbnail_320_height,
          thumbnail_640_key, thumbnail_640_width, thumbnail_640_height)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
        [
          id,
          image.width,
          image.height,
          image.mime,
          image.original.byteLength,
          `${id}-original`,
          `${id}-320.avif`,
          image.thumbnail320.width,
          image.thumbnail320.height,
          `${id}-640.avif`,
          image.thumbnail640.width,
          image.thumbnail640.height,
        ],
      );
      this.db.run(
        `
        INSERT INTO pins (id, media_id, source_url, provider, created_at,
          updated_at, status, idempotency_key, request_hash)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
      `,
        [id, id, source.sourceUrl, source.provider, now, now, key, hash],
      );
    })();
    return this.byId(id)!;
  }

  publish(id: string) {
    this.db.run(
      "UPDATE pins SET status = 'ready' WHERE id = ? AND status = 'pending'",
      [id],
    );
    return toPin(this.byId(id)!);
  }

  private assignTag(id: string, { name, label }: Tag) {
    this.db.run(
      "INSERT INTO tags (name, label) VALUES (?, ?) ON CONFLICT (name) DO NOTHING",
      [name, label],
    );
    this.db.run(
      "INSERT INTO pin_tags (pin_id, tag_name) VALUES (?, ?) ON CONFLICT (pin_id, tag_name) DO NOTHING",
      [id, name],
    );
  }

  addTagToPins(ids: string[], label: string): BulkTagResponse {
    const tag = { name: normalizeTag(label), label };
    return this.db
      .transaction(() => {
        const now = new Date().toISOString();
        const results = [...new Set(ids)].map(
          (id): BulkTagResponse["results"][number] => {
            const row = this.byId(id);
            if (row?.status !== "ready") return { status: "missing", id };
            const pin = toPin(row);
            if (pin.tags.some(({ name }) => name === tag.name))
              return { status: "already_tagged", pin };
            if (pin.tags.length >= MAX_PIN_TAGS)
              return { status: "at_limit", pin };
            this.assignTag(id, tag);
            this.db.run("UPDATE pins SET updated_at = ? WHERE id = ?", [
              now,
              id,
            ]);
            return { status: "added", pin: toPin(this.byId(id)!) };
          },
        );
        return { results };
      })
      .immediate();
  }

  update(id: string, update: PinUpdate) {
    return this.db
      .transaction(() => {
        if (this.byId(id)?.status !== "ready") return null;
        if (update.note !== undefined) {
          this.db.run("UPDATE pins SET note = ? WHERE id = ?", [
            update.note,
            id,
          ]);
        }
        if (update.tags !== undefined) {
          this.db.run("DELETE FROM pin_tags WHERE pin_id = ?", [id]);
          for (const label of update.tags) {
            this.assignTag(id, { name: normalizeTag(label), label });
          }
        }
        if (update.tagChanges) {
          for (const name of new Set(
            update.tagChanges.remove.map(normalizeTag),
          )) {
            this.db.run(
              "DELETE FROM pin_tags WHERE pin_id = ? AND tag_name = ?",
              [id, name],
            );
          }
          for (const label of update.tagChanges.add) {
            this.assignTag(id, { name: normalizeTag(label), label });
          }
        }
        this.db.run("UPDATE pins SET updated_at = ? WHERE id = ?", [
          new Date().toISOString(),
          id,
        ]);
        const pin = toPin(this.byId(id)!);
        if (update.tagChanges && pin.tags.length > MAX_PIN_TAGS)
          throw new ApiFailure(
            400,
            "invalid_request",
            `Each pin can have up to ${MAX_PIN_TAGS} tags.`,
          );
        return pin;
      })
      .immediate();
  }

  markDeleting(id: string) {
    this.db.run(
      "UPDATE pins SET status = 'deleting' WHERE id = ? AND status = 'ready'",
      [id],
    );
  }

  unfinished() {
    return this.db
      .query<PinRow, []>(`${selectPins} WHERE pins.status != 'ready'`)
      .all();
  }

  forget(row: PinRow) {
    this.db.transaction(() => {
      this.db.run(
        `
        INSERT OR IGNORE INTO retired_save_keys (idempotency_key)
        SELECT idempotency_key FROM pins WHERE id = ? AND status = 'deleting'
      `,
        [row.id],
      );
      this.db.run("DELETE FROM pins WHERE id = ? AND status != 'ready'", [
        row.id,
      ]);
      this.db.run("DELETE FROM media WHERE id = ?", [row.media_id]);
    })();
  }
}
