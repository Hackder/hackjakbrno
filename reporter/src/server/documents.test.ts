import assert from "node:assert/strict";
import { test } from "node:test";
import { readDocument, renderMarkdown, startingManuals } from "./documents.ts";

function encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

await test("Markdown renders safely: no raw HTML, no script links", () => {
  const html = renderMarkdown(
    [
      "# Hi <b>there</b>",
      "",
      "<script>alert(1)</script>",
      "",
      '<img src=x onerror="alert(1)"> [x](javascript:alert(1))',
      "",
      "![schema](img/schema.png)",
    ].join("\n"),
  );
  assert.doesNotMatch(html, /<script|<b>|<img|onerror="|javascript:/i);
  assert.match(html, /&lt;script&gt;/);
  assert.match(
    html,
    /<a target="_blank" rel="noopener noreferrer" href="img\/schema.png">schema<\/a>/,
  );
});

await test("Markdown: GFM and ==highlights== outside code", () => {
  const html = renderMarkdown(
    [
      "Text ==důležité== a `==kód==`.",
      "",
      "| A | B |",
      "|---|---|",
      "| 1 | 2 |",
      "",
      "```",
      "a ==b==",
      "```",
    ].join("\n"),
  );
  assert.match(html, /<mark>důležité<\/mark>/);
  assert.match(html, /<code>==kód==<\/code>/);
  assert.match(html, /<pre><code>a ==b==/);
  assert.match(html, /<table>/);
});

await test("readDocument: type, title, chunks by heading", async () => {
  const long = Array.from({ length: 450 }, (_, n) => `slovo${String(n)}`);
  const markdown = await readDocument(
    "navod.md",
    encode(
      [
        "Úvod",
        "## Objednání &amp; <i>pacient</i>",
        "Text.",
        "## Objednání",
        long.join(" "),
      ].join("\n\n"),
    ),
  );
  assert.ok(markdown.ok);
  assert.equal(markdown.value.title, "Objednání & <i>pacient</i>");
  assert.match(markdown.value.html ?? "", /<h2 id="md-objednani-i-pacient-i">/);
  assert.match(markdown.value.html ?? "", /<h2 id="md-objednani">/);
  const [intro, first, ...rest] = markdown.value.chunks;
  assert.deepEqual(intro, { anchor: "", label: "", text: "Úvod" });
  assert.deepEqual(first, {
    anchor: "md-objednani-i-pacient-i",
    label: "Objednání & <i>pacient</i>",
    text: "Objednání & <i>pacient</i> Text.",
  });
  // A long section: split between words, every part under the same anchor.
  assert.ok(rest.length > 1);
  assert.ok(rest.every((chunk) => chunk.anchor === "md-objednani"));
  assert.ok(rest.every((chunk) => chunk.text.length <= 600));
  assert.equal(
    rest.map((chunk) => chunk.text).join(" "),
    ["Objednání", ...long].join(" "),
  );

  const untitled = await readDocument("Postup.markdown", encode("text"));
  assert.ok(untitled.ok);
  assert.equal(untitled.value.title, "Postup");

  assert.equal((await readDocument("x.pdf", encode("# no pdf"))).ok, false);
  assert.equal((await readDocument("x.docx", encode("text"))).ok, false);
  assert.equal(
    (await readDocument("x.md", new Uint8Array([0xff, 0xfe, 0x00]))).ok,
    false,
  );
});

await test("the starting manuals: the CSV list with the files we had", async () => {
  const manuals = await startingManuals();
  assert.equal(manuals.length, 85);
  const withFile = manuals.filter((manual) => manual.file !== null);
  const rt = withFile.find(
    (manual) => manual.file?.name.endsWith(".pdf") === true,
  );
  // The RT manual PDF is hospital material, absent from the public copy.
  assert.equal(withFile.length, rt === undefined ? 9 : 10);
  const approval = manuals.find(
    (manual) => manual.title === "Chemoterapie – schválení",
  );
  assert.equal(approval?.file?.name, "chemoterapie-schvaleni.md");
  assert.equal(approval.screens, "Chemoterapie, Oprava instrukce Chemo plán");
  if (rt?.file == null) {
    return;
  }
  const pdf = await readDocument(rt.file.name, rt.file.bytes);
  assert.ok(pdf.ok);
  assert.equal(pdf.value.format, "pdf");
  assert.equal(pdf.value.pages, 10);
  assert.equal(pdf.value.chunks[0]?.anchor, "page=1");
  assert.equal(pdf.value.chunks.at(-1)?.anchor, "page=10");
  // Short chunks without the running header ("V2") and page numbers.
  assert.ok(pdf.value.chunks.every((chunk) => chunk.text.length <= 600));
  assert.ok(pdf.value.chunks.every((chunk) => !/^(V2|\d+) /.test(chunk.text)));
});
