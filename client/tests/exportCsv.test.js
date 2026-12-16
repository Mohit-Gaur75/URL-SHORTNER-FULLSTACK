import test from "node:test";
import assert from "node:assert/strict";
import { escapeCsvCell, buildCsvContent, downloadCsv, downloadJson } from "../src/utils/exportCsv.js";

test("escapeCsvCell handles nulls, quotes, commas, and newlines", () => {
  assert.equal(escapeCsvCell(null), '""');
  assert.equal(escapeCsvCell(undefined), '""');
  assert.equal(escapeCsvCell('hello "world"'), '"hello ""world"""');
  assert.equal(escapeCsvCell("a,b\nc"), '"a,b\nc"');
  assert.equal(escapeCsvCell(42), '"42"');
  assert.equal(escapeCsvCell(-5), '"-5"'); // numeric values stay numeric
});

test("escapeCsvCell neutralizes spreadsheet formula injection in strings", () => {
  for (const payload of [
    "=SUM(A1:A2)",
    "+1+1",
    "-cmd|' /C calc'!A0",
    "@IMPORTXML(\"https://evil\")",
    "\t=1+1",
    "\r=1+1",
    "  =1+1",
  ]) {
    const escaped = escapeCsvCell(payload);
    assert.ok(escaped.startsWith(`"'`), `Expected leading apostrophe inside quotes for ${JSON.stringify(payload)}, got ${escaped}`);
  }
});

test("buildCsvContent joins headers and rows with CRLF", () => {
  const csv = buildCsvContent(
    ["Code", "URL", "Clicks"],
    [
      ["abc", "https://example.com", 10],
      ["def", '=HYPERLINK("https://evil")', 0],
    ]
  );

  assert.equal(
    csv,
    '"Code","URL","Clicks"\r\n"abc","https://example.com","10"\r\n"def","\'=HYPERLINK(""https://evil"")","0"'
  );
});

test("downloadCsv and downloadJson create blob URL, click anchor, and revoke URL", () => {
  const origCreate = globalThis.URL.createObjectURL;
  const origRevoke = globalThis.URL.revokeObjectURL;
  const origDoc = globalThis.document;

  const events = [];
  const fakeAnchor = {
    href: "",
    download: "",
    click() {
      events.push(["click", this.download, this.href]);
    },
  };

  globalThis.URL.createObjectURL = (blob) => {
    events.push(["blob", blob.type]);
    return "blob:fake-url";
  };
  globalThis.URL.revokeObjectURL = (url) => {
    events.push(["revoke", url]);
  };
  globalThis.document = {
    createElement: () => fakeAnchor,
    body: {
      appendChild: (el) => events.push(["append", el === fakeAnchor]),
      removeChild: (el) => events.push(["remove", el === fakeAnchor]),
    },
  };

  try {
    downloadCsv("links.csv", ["A"], [["v"]]);
    assert.deepEqual(events.slice(0, 5), [
      ["blob", "text/csv;charset=utf-8;"],
      ["append", true],
      ["click", "links.csv", "blob:fake-url"],
      ["remove", true],
      ["revoke", "blob:fake-url"],
    ]);

    events.length = 0;
    downloadJson("report.json", { ok: true });
    assert.deepEqual(events, [
      ["blob", "application/json;charset=utf-8;"],
      ["append", true],
      ["click", "report.json", "blob:fake-url"],
      ["remove", true],
      ["revoke", "blob:fake-url"],
    ]);
  } finally {
    globalThis.URL.createObjectURL = origCreate;
    globalThis.URL.revokeObjectURL = origRevoke;
    globalThis.document = origDoc;
  }
});
