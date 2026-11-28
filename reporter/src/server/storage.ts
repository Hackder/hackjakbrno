import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod/v4";
import { env } from "./env.ts";
import {
  type IrisConnection,
  irisConnection,
  irisQuery,
} from "./search/iris.ts";
import type { Settings } from "./settings.ts";
import { exhaustiveCheck } from "./utils.ts";

// Where the reports' recordings and images and the manuals' files live:
// objects by key, in a local folder (the default), an S3-compatible bucket
// or InterSystems IRIS (settings: storage). The database holds only the
// keys. A key is the object's path in the folder, in the bucket (after the
// prefix) and its ObjectKey in IRIS alike, so moving between them is a
// copy: `aws s3 sync data/objects s3://<bucket>/<prefix>`.

export interface ObjectStore {
  put(key: string, data: Buffer): Promise<void>;
  /** Null: there is no object under the key. */
  get(key: string): Promise<Buffer | null>;
  /** No error when there is none. */
  delete(key: string): Promise<void>;
}

/** Where a report's objects go. */
export interface ReportKeys {
  replay: string;
  /** An attachment's, by its position and name. */
  attachment(position: number, name: string): string;
}

/**
 * The keys of a new report's objects, in a folder of their own. Not the
 * report's id: the objects are stored before the row, so a row never
 * points at an object that is not there.
 */
export function newReportKeys(): ReportKeys {
  const folder = `reports/${randomUUID()}`;
  return {
    replay: `${folder}/replay.json.gz`,
    attachment(position, name) {
      // The number keeps equal names apart.
      return `${folder}/attachments/${String(position + 1)}-${safeName(name)}`;
    },
  };
}

/**
 * The key of a manual's file (src/server/documents.ts), new for each
 * upload, so a replaced file never overwrites the one a row points at.
 */
export function newDocumentKey(name: string): string {
  return `documents/${randomUUID()}/${safeName(name)}`;
}

/**
 * ASCII letters, digits, ".", "-" and "_": the same file name in every
 * file system and bucket.
 */
function safeName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\w.-]+/g, "_")
    .slice(0, 100);
}

// The default folder: `objects` next to a database file.
const DEFAULT_FOLDER = join(
  dirname(
    env.DATABASE_URL.startsWith("file:")
      ? env.DATABASE_URL.slice("file:".length)
      : "data/reporter.db",
  ),
  "objects",
);

/**
 * The store the settings choose; read the settings at use time. IRIS is
 * reached on the search's connection (Vyhledávání → IRIS).
 */
export function objectStore({
  storage,
  search,
}: Pick<Settings, "storage" | "search">): ObjectStore {
  switch (storage.backend) {
    case "folder":
      return folderStore(
        storage.folder === "" ? DEFAULT_FOLDER : storage.folder,
      );
    case "s3":
      return s3Store(storage);
    case "iris":
      return irisStore(irisConnection(search));
    default:
      return exhaustiveCheck(storage.backend);
  }
}

function folderStore(folder: string): ObjectStore {
  return {
    async put(key, data) {
      const path = join(folder, key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data);
    },
    async get(key) {
      try {
        return await readFile(join(folder, key));
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        ) {
          return null;
        }
        throw error;
      }
    },
    async delete(key) {
      await rm(join(folder, key), { force: true });
    },
  };
}

// An S3-compatible bucket over its REST API, path-style
// (endpoint/bucket/key), so MinIO and Ceph work as well as AWS.
function s3Store(storage: Settings["storage"]): ObjectStore {
  async function send(
    method: "PUT" | "GET" | "DELETE",
    key: string,
    payload: Buffer = Buffer.alloc(0),
  ): Promise<Response> {
    const prefix = storage.prefix.replace(/^\/+|\/+$/g, "");
    const path = [storage.bucket, ...(prefix === "" ? [] : [prefix]), key]
      .join("/")
      .split("/")
      .map(encodeSegment)
      .join("/");
    const url = new URL(`/${path}`, storage.endpoint);
    const response = await fetch(url, {
      method,
      headers: signV4({
        method,
        url,
        headers: {},
        payload,
        now: Temporal.Now.instant(),
        region: storage.region,
        accessKeyId: storage.accessKeyId,
        secretAccessKey: storage.secretAccessKey,
      }),
      body: method === "PUT" ? new Uint8Array(payload) : undefined,
      signal: AbortSignal.timeout(storage.timeoutMs),
    });
    const missing = response.status === 404 && method !== "PUT";
    if (!response.ok && !missing) {
      const text = (await response.text()).slice(0, 300);
      throw new Error(
        `S3 ${method} ${key}: ${String(response.status)} ${text}`,
      );
    }
    return response;
  }
  return {
    async put(key, data) {
      await send("PUT", key, data);
    },
    async get(key) {
      const response = await send("GET", key);
      return response.status === 404
        ? null
        : Buffer.from(await response.arrayBuffer());
    },
    async delete(key) {
      await send("DELETE", key);
    },
  };
}

/**
 * The bytes of one row of Storage.Object: one SQL value is at most IRIS's
 * longest string, 3,641,144 characters.
 */
const PART_BYTES = 3_000_000;

// Objects in InterSystems IRIS (iris/setup.sql: Storage.Object), each in
// binary streams of up to PART_BYTES, one row per part, over the SQL calls
// search makes (search/iris.ts). The bytes travel as Latin-1 text, one
// character per byte, with a space in front both ways: the Atelier API
// turns a value that starts like JSON ("[", "{") into JSON.
function irisStore(connection: IrisConnection): ObjectStore {
  return {
    async put(key, data) {
      await irisQuery(
        connection,
        z.unknown(),
        "DELETE FROM Storage.Object WHERE ObjectKey = ?",
        [key],
      );
      // One part even when empty: a row says the object is there.
      const parts = Math.max(1, Math.ceil(data.length / PART_BYTES));
      for (let part = 0; part < parts; part += 1) {
        const bytes = data.subarray(part * PART_BYTES, (part + 1) * PART_BYTES);
        await irisQuery(
          connection,
          z.unknown(),
          "INSERT INTO Storage.Object (ObjectKey, Part, Data) VALUES (?, ?, SUBSTRING(?, 2))",
          [key, part, ` ${bytes.toString("latin1")}`],
        );
      }
    },
    async get(key) {
      const rows = await irisQuery(
        connection,
        z.object({ Data: z.string().nullable() }),
        `SELECT ' ' || SUBSTRING(Data, 1, ${String(PART_BYTES)}) AS Data
           FROM Storage.Object WHERE ObjectKey = ? ORDER BY Part`,
        [key],
      );
      if (rows.length === 0) {
        return null;
      }
      // An empty stream reads as NULL.
      return Buffer.concat(
        rows.map((row) => Buffer.from((row.Data ?? " ").slice(1), "latin1")),
      );
    },
    async delete(key) {
      await irisQuery(
        connection,
        z.unknown(),
        "DELETE FROM Storage.Object WHERE ObjectKey = ?",
        [key],
      );
    },
  };
}

// A path segment as S3 signs it: everything but A-Z a-z 0-9 - . _ ~
// percent-encoded (encodeURIComponent leaves !'()* as they are).
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

/** A request to sign: `url`'s path is already encoded (`encodeSegment`). */
export interface SignInput {
  method: string;
  url: URL;
  /** More headers to sign and send, lowercase names. */
  headers: Record<string, string>;
  payload: Uint8Array;
  now: Temporal.Instant;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/**
 * The headers of an S3 request signed with AWS Signature Version 4 (the
 * payload's hash, the time, Authorization), besides Host, which fetch sets
 * from the URL. No query string: the store never sends one.
 */
export function signV4({
  method,
  url,
  headers,
  payload,
  now,
  region,
  accessKeyId,
  secretAccessKey,
}: SignInput) {
  const amzDate = now.toString({ smallestUnit: "second" }).replace(/[-:]/g, "");
  const sent = {
    ...headers,
    "x-amz-content-sha256": sha256Hex(payload),
    "x-amz-date": amzDate,
  };
  // Sorted by code point, as AWS sorts them.
  const signed = Object.entries({ ...sent, host: url.host }).sort(([a], [b]) =>
    a < b ? -1 : 1,
  );
  const names = signed.map(([name]) => name).join(";");
  const canonical = [
    method,
    url.pathname,
    "",
    ...signed.map(([name, value]) => `${name}:${value.trim()}`),
    "",
    names,
    sent["x-amz-content-sha256"],
  ].join("\n");
  const scope = `${amzDate.slice(0, 8)}/${region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonical)];
  const key = [amzDate.slice(0, 8), region, "s3", "aws4_request"].reduce<
    string | Buffer
  >((previous, part) => hmac(previous, part), `AWS4${secretAccessKey}`);
  const signature = createHmac("sha256", key)
    .update(toSign.join("\n"))
    .digest("hex");
  return {
    ...sent,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names}, Signature=${signature}`,
  };
}
