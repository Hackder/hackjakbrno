import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { type IncomingMessage, createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { z } from "zod/v4";
import { settingsFrom } from "./settings.ts";
import { newReportKeys, objectStore, signV4 } from "./storage.ts";

// AWS's published Signature Version 4 examples for S3 ("Examples: Signature
// Calculations in AWS Signature Version 4", authenticating requests in the
// Authorization header), with its example credentials.
const AWS_EXAMPLE = {
  now: Temporal.Instant.from("2013-05-24T00:00:00Z"),
  region: "us-east-1",
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
};

await test("signV4 matches AWS's examples", () => {
  const get = signV4({
    ...AWS_EXAMPLE,
    method: "GET",
    url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"),
    headers: { range: "bytes=0-9" },
    payload: new Uint8Array(),
  });
  assert.equal(
    get.authorization,
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );
  const put = signV4({
    ...AWS_EXAMPLE,
    method: "PUT",
    url: new URL("https://examplebucket.s3.amazonaws.com/test%24file.text"),
    headers: {
      date: "Fri, 24 May 2013 00:00:00 GMT",
      "x-amz-storage-class": "REDUCED_REDUNDANCY",
    },
    payload: Buffer.from("Welcome to Amazon S3."),
  });
  assert.equal(
    put.authorization,
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class, Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
  );
});

const { storage: DEFAULTS, search } = settingsFrom(new Map());
const IMAGE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]);

await test("the folder store keeps objects under their keys", async () => {
  const folder = await mkdtemp(join(tmpdir(), "reporter-objects-"));
  try {
    const store = objectStore({ storage: { ...DEFAULTS, folder }, search });
    const keys = newReportKeys();
    const key = keys.attachment(0, "Snímek obrazovky (1).png");
    assert.match(
      key,
      /^reports\/[0-9a-f-]{36}\/attachments\/1-Snimek_obrazovky_1_\.png$/,
    );
    assert.equal(await store.get(key), null);
    await store.put(key, IMAGE);
    assert.deepEqual(await readFile(join(folder, key)), IMAGE);
    assert.deepEqual(await store.get(key), IMAGE);
    await store.delete(key);
    await store.delete(key);
    assert.equal(await store.get(key), null);
  } finally {
    await rm(folder, { recursive: true });
  }
});

interface Received {
  method: string;
  path: string;
  authorization: string;
  contentSha256: string;
  body: Buffer;
}

async function bodyOf(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    // SAFETY: a request without setEncoding streams Buffers.
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

await test("the S3 store sends signed path-style requests", async () => {
  // A fake bucket: keeps what is put, answers 404 for the rest.
  const objects = new Map<string, Buffer>();
  const received: Received[] = [];
  const server = createServer((request, response) => {
    void bodyOf(request).then((body) => {
      const path = request.url ?? "";
      received.push({
        method: request.method ?? "",
        path,
        authorization: request.headers.authorization ?? "",
        contentSha256: String(request.headers["x-amz-content-sha256"]),
        body,
      });
      const stored = objects.get(path);
      if (path.endsWith("/broken")) {
        response.writeHead(500).end("<Error>InternalError</Error>");
      } else if (request.method === "PUT") {
        objects.set(path, body);
        response.writeHead(200).end();
      } else if (request.method === "DELETE") {
        objects.delete(path);
        response.writeHead(204).end();
      } else if (stored === undefined) {
        response.writeHead(404).end("<Error>NoSuchKey</Error>");
      } else {
        response.writeHead(200).end(stored);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = z.object({ port: z.number() }).parse(server.address());
    const store = objectStore({
      storage: {
        ...DEFAULTS,
        backend: "s3",
        endpoint: `http://127.0.0.1:${String(port)}`,
        bucket: "nemocnice",
        prefix: "/reporter/",
        accessKeyId: "AKIDTEST",
        secretAccessKey: "secret",
      },
      search,
    });
    const key = "reports/abc/attachments/1-chyba (1).png";
    await store.put(key, IMAGE);
    assert.deepEqual(await store.get(key), IMAGE);
    await store.delete(key);
    assert.equal(await store.get(key), null);
    await assert.rejects(store.put("reports/abc/broken", IMAGE), /S3 PUT.*500/);

    assert.deepEqual(
      received.slice(0, 4).map(({ method, path }) => `${method} ${path}`),
      [
        "PUT /nemocnice/reporter/reports/abc/attachments/1-chyba%20%281%29.png",
        "GET /nemocnice/reporter/reports/abc/attachments/1-chyba%20%281%29.png",
        "DELETE /nemocnice/reporter/reports/abc/attachments/1-chyba%20%281%29.png",
        "GET /nemocnice/reporter/reports/abc/attachments/1-chyba%20%281%29.png",
      ],
    );
    for (const request of received) {
      assert.match(
        request.authorization,
        /^AWS4-HMAC-SHA256 Credential=AKIDTEST\/\d{8}\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
      );
      assert.equal(
        request.contentSha256,
        createHash("sha256").update(request.body).digest("hex"),
      );
    }
    assert.deepEqual(received[0]?.body, IMAGE);
  } finally {
    server.close();
  }
});
