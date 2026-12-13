"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const core = require("../core.js");

const signedExample = (payload, header = { alg: "HS256", typ: "JWT" }) => {
  const segment = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return [segment(header), segment(payload), header.alg === "none" ? "" : "c2ln"].join(".");
};

const examples = [
  ["json", '{"user":{"name":"Ada"},"active":true}'],
  ["jwt", signedExample({ sub: "demo-user", name: "José ☃", exp: 1800000000 })],
  ["cron", "*/15 9-17 * JAN-DEC MON-FRI"],
  ["timestamp", "1767225600000"],
  ["color", "hsl(200 50% 40%)"],
  ["url", "https://example.com/?view=latest"],
  ["csv", 'name,value\n"Ada, Jr.",3'],
  ["env", "# Local config\nPORT=3000\nDEBUG=true"],
  ["base64", "SGVsbG8="],
  ["text", "A plain sentence with spaces."]
];

for (const [type, example] of examples) {
  test(`detects ${type} with a label and confidence`, () => {
    const match = core.detect(example);
    assert.equal(match.type, type);
    assert.equal(typeof match.label, "string");
    assert.ok(match.label.length > 0);
    assert.ok(match.confidence > 0 && match.confidence <= 1);
  });
}

test("resolves overlapping or malformed inputs conservatively", () => {
  assert.equal(core.detect("1767225600").type, "timestamp");
  assert.equal(core.detect("null").type, "json");
  assert.equal(core.detect("false").type, "json");
  assert.equal(core.detect("42").type, "json");
  assert.equal(core.detect("KEY=").type, "env");
  assert.equal(core.detect("SGV5").type, "base64");
  assert.equal(core.detect("4piD").type, "base64");
  assert.equal(core.detect("hello").type, "text");
  assert.equal(core.detect("{broken json}").type, "text");
  assert.equal(core.detect("99 0 * * *").type, "text");
  assert.equal(core.detect("not.a.token").type, "text");
  assert.equal(core.detect("a,b\n1,2,3").type, "text");
  assert.equal(core.detect("A\tB\n\t").label, "TSV");
});

test("formats JSON while preserving exact scalar spellings", () => {
  const source = ' { "n": 900719925474099312345, "text": "a b", "n": 1e+99, "arr": [{}, []] } ';
  assert.equal(core.formatJson(source, false),
    '{"n":900719925474099312345,"text":"a b","n":1e+99,"arr":[{},[]]}');
  assert.equal(core.formatJson('{"a":[1,{"b":null}],"c":{}}'),
    '{\n  "a": [\n    1,\n    {\n      "b": null\n    }\n  ],\n  "c": {}\n}');
  assert.equal(core.formatJson('"a\\n b"'), '"a\\n b"');
  assert.equal(core.formatJson("null"), "null");
  assert.throws(() => core.formatJson("[1,]"), SyntaxError);
});

test("counts JSON tree shape and nesting", () => {
  assert.deepEqual(core.jsonStats({ entries: [null, { ok: true }] }),
    { keys: 2, objects: 2, arrays: 1, values: 5, depth: 3 });
});

test("generates nested TypeScript interfaces, optional fields and unions", () => {
  const output = core.toTypeScript({
    "entry-list": [{ id: 1, extra: null }, { id: "test" }, null],
    empty: [],
    rows: [[1, 2], [null, true]],
    EntryList: { label: "different object shape" }
  });
  assert.match(output, /^export interface Root \{/);
  assert.match(output, /"entry-list": \(null \| EntryList\)\[\];/);
  assert.match(output, /interface EntryList \{\n  id: number \| string;\n  extra\?: null;/);
  assert.match(output, /empty: unknown\[\];/);
  assert.match(output, /rows: \(number \| null \| boolean\)\[\]\[\];/);
  assert.match(output, /interface EntryList2 \{/);
  assert.match(core.toTypeScript([{ id: 1 }]), /^export type Root = RootItem\[\];/);
  assert.equal(core.toTypeScript(null), "export type Root = null;");
  assert.equal(core.toTypeScript({}), "export interface Root {}");
});

test("parses wildcard, steps, ranges, lists and case-insensitive cron names", () => {
  const expression = "0,10-20/5 */6 * jan,Dec mon-fri";
  const cron = core.parseCron(expression);
  assert.deepEqual(cron.minute.values, [0, 10, 15, 20]);
  assert.deepEqual(cron.hour.values, [0, 6, 12, 18]);
  assert.deepEqual(cron.month.values, [1, 12]);
  assert.deepEqual(cron.weekday.values, [1, 2, 3, 4, 5]);
  assert.match(core.describeCron("0 9 * * MON-FRI"), /09:00 on Monday through Friday/);
  assert.match(core.describeCron("*/35 * * * *"), /within each hour/);
});

test("rejects unsupported and out-of-range cron syntax", () => {
  for (const expression of [
    "@daily", "* * * *", "* * * * * *", "60 * * * *", "*/0 * * * *",
    "* * 0 * *", "5-1 * * * *", "* * * FOO *", "* * * * 8", "0 * * *\nMON"
  ]) {
    assert.throws(() => core.parseCron(expression), Error, expression);
  }
});

const isoRuns = (expression, from, count) => core.nextRuns(expression, new Date(from), count)
  .map((date) => date.toISOString());

test("finds cron runs strictly after the start across UTC date boundaries", () => {
  assert.deepEqual(isoRuns("*/15 * * * *", "2025-12-31T23:45:00Z", 3), [
    "2026-01-01T00:00:00.000Z", "2026-01-01T00:15:00.000Z", "2026-01-01T00:30:00.000Z"
  ]);
  assert.deepEqual(isoRuns("* * * * *", "2026-01-01T00:00:00.050Z", 1), ["2026-01-01T00:01:00.000Z"]);
  assert.deepEqual(isoRuns("*/35 * * * *", "2026-01-01T00:35:00Z", 2), [
    "2026-01-01T01:00:00.000Z", "2026-01-01T01:35:00.000Z"
  ]);
  assert.deepEqual(isoRuns("* * * * *", "2026-01-01T00:00:00Z", 0), []);
});

test("applies cron day matching, including Sundays, weekdays and month lengths", () => {
  assert.deepEqual(isoRuns("0 9 1 JAN MON", "2026-01-01T09:00:00Z", 3), [
    "2026-01-05T09:00:00.000Z", "2026-01-12T09:00:00.000Z", "2026-01-19T09:00:00.000Z"
  ]);
  assert.deepEqual(isoRuns("0 0 * * 7", "2026-01-03T16:00:00Z", 1), ["2026-01-04T00:00:00.000Z"]);
  assert.deepEqual(isoRuns("0 0 */2 * MON", "2026-01-01T00:00:00Z", 1), ["2026-01-05T00:00:00.000Z"]);
  assert.deepEqual(isoRuns("0 0 29 FEB *", "2096-02-29T00:00:00Z", 2), [
    "2104-02-29T00:00:00.000Z", "2108-02-29T00:00:00.000Z"
  ]);
  assert.deepEqual(isoRuns("0 0 31 FEB *", "2026-01-01T00:00:00Z", 5), []);
  assert.throws(() => core.nextRuns("* * * * *", new Date(NaN)), /date/);
});

test("preserves quoted CSV commas, doubled quotes, and newlines", () => {
  const table = core.parseCsv('\uFEFFname,note,count\r\n"Smith, A.","said ""hi""\r\nthen left",3\r\nLee,,0\r\n');
  assert.equal(table.delimiter, ",");
  assert.deepEqual(table.headers, ["name", "note", "count"]);
  assert.deepEqual(table.rows[0], ["Smith, A.", 'said "hi"\r\nthen left', "3"]);
  assert.deepEqual(core.csvToJson(table), [
    { name: "Smith, A.", note: 'said "hi"\r\nthen left', count: 3 },
    { name: "Lee", note: null, count: 0 }
  ]);
  assert.deepEqual(core.csvColumns(table)[2].numeric, { count: 2, min: 0, max: 3, mean: 1.5 });
  assert.deepEqual(core.csvToJson(core.parseCsv('a,b\n1,"  "')), [{ a: 1, b: "  " }]);
  assert.throws(() => core.parseCsv('a,b\n1,"open'), /consistent/);
  assert.throws(() => core.parseCsv('a,b\n1,"ok"oops', ","), /Unexpected/);
});

test("infers TSV columns without coercing identifiers, mixed columns or unsafe integers", () => {
  const table = core.parseCsv("id\tok\tid\tid_2\t__proto__\t\n001\tTRUE\t3\t3\tyes\t\n002\tfalse\tword\t9007199254740993\tno\t");
  assert.equal(table.delimiter, "\t");
  assert.deepEqual(table.headers, ["id", "ok", "id_3", "id_2", "__proto__", "column_6"]);
  assert.deepEqual(core.csvColumns(table).map(({ type }) => type),
    ["string", "boolean", "string", "string", "string", "empty"]);
  const [first, second] = core.csvToJson(table);
  assert.equal(first.id, "001");
  assert.equal(first.ok, true);
  assert.equal(first.__proto__, "yes");
  assert.equal(Object.getPrototypeOf(first), Object.prototype);
  assert.equal(second.id_2, "9007199254740993");
  assert.equal(second.column_6, null);
});

test("parses and converts shorthand hex, RGB percentages, HSL angles and alpha", () => {
  assert.equal(core.colorFormats(core.parseColor("#abc")).hex, "#AABBCC");
  assert.equal(core.colorFormats(core.parseColor("rgb(100%, 0%, 0%)")).hsl, "hsl(0 100% 50%)");
  assert.equal(core.colorFormats(core.parseColor("hsl(.5turn 100% 50%)")).hex, "#00FFFF");
  assert.equal(core.colorFormats(core.parseColor("rgba(255, 0, 128, .5)")).hex, "#FF008080");
  assert.equal(core.colorFormats(core.parseColor("#1234")).rgb, "rgb(17 34 51 / 0.2667)");
  assert.equal(core.colorFormats(core.parseColor("hsl(-120 100% 50%)")).hex, "#0000FF");
  assert.throws(() => core.parseColor("rgb(256 0 0)"), /out of range/);
  assert.throws(() => core.parseColor("#12345"), /Expected/);
});

test("calculates WCAG contrast and generates shades around the source", () => {
  assert.equal(core.contrastRatio("#000", "#fff"), 21);
  assert.equal(core.contrastRatio("#fff", "#fff"), 1);
  assert.ok(core.contrastRatio("#777", "#fff") < 4.5);
  assert.ok(core.contrastRatio("#767676", "#fff") >= 4.5);
  assert.equal(core.contrastRatio("#0000", "#fff"), 1);
  const shades = core.colorShades(core.parseColor("#ff0000"));
  assert.equal(shades.length, 7);
  assert.equal(shades[3], "#FF0000");
  assert.equal(shades[0], "#660000");
  assert.equal(shades[6], "#FF9999");
});

test("decodes base64url JWT claims and reports expiry against a supplied clock", () => {
  const payload = { name: "José ☃", exp: 1800000000 };
  const decoded = core.decodeJwt(signedExample(payload));
  assert.deepEqual(decoded.payload, payload);
  assert.equal(decoded.header.alg, "HS256");
  assert.equal(decoded.signatureVerified, false);
  assert.equal(core.jwtExpiry(payload, 1799999999000).delta, 1000);
  assert.equal(core.jwtExpiry(payload, 1799999999000).status, "unexpired");
  assert.equal(core.jwtExpiry(payload, 1800000000000).status, "expired");
  assert.equal(core.jwtExpiry({}, 0).status, "missing");
  assert.equal(core.jwtExpiry({ exp: "1800000000" }, 0).status, "invalid");
  assert.equal(core.decodeJwt(signedExample({}, { alg: "none" })).signatureVerified, false);
  assert.throws(() => core.decodeJwt(signedExample(payload).replace(/\.[^.]+$/, ".A")), /Base64/);
  assert.throws(() => core.decodeJwt(signedExample({}, { alg: "none" }) + "Zg"), /signature segment/);
});

test("converts seconds and milliseconds and reports relative time", () => {
  assert.equal(core.parseTimestamp("1767225600").unit, "seconds");
  assert.equal(core.parseTimestamp("1767225600000").unit, "milliseconds");
  assert.equal(core.parseTimestamp("1767225600").iso, "2026-01-01T00:00:00.000Z");
  assert.equal(core.parseTimestamp("1767225600000").utc, "Thu, 01 Jan 2026 00:00:00 GMT");
  assert.equal(core.parseTimestamp("-0000000001").iso, "1969-12-31T23:59:59.000Z");
  assert.equal(core.relativeTime(-3600000), "1 hour ago");
});

test("edits URL query values without dropping duplicate names or fragments", () => {
  const url = "https://example.com:8443/events?tag=a&tag=b&space=a%20b#today";
  const parsed = core.parseUrl(url);
  assert.equal(parsed.host, "example.com:8443");
  assert.deepEqual(parsed.params, [["tag", "a"], ["tag", "b"], ["space", "a b"]]);
  assert.equal(core.rebuildUrl(url, parsed.params), url);
  assert.equal(core.parseUrl("file:/tmp/demo.txt").href, "file:///tmp/demo.txt");
  assert.equal(core.rebuildUrl(url, [["tag", "a"], ["tag", "x & y"]]),
    "https://example.com:8443/events?tag=a&tag=x+%26+y#today");
  assert.throws(() => core.parseUrl("javascript:alert(1)"));
  assert.throws(() => core.parseUrl("https://example.com/line\nbreak"));
});

test("reads environment assignments with comments, quotes, duplicates and empty values", () => {
  const entries = core.parseEnv('# config\nexport API_KEY="local#value" # trailing\nEMPTY=""\nAPI_KEY=repeated\nMULTI="first  \nsecond\\nline"');
  assert.equal(entries[0].value, "local#value");
  assert.equal(entries[0].line, 2);
  assert.equal(entries[1].empty, true);
  assert.equal(entries[2].duplicate, true);
  assert.equal(entries[3].value, "first  \nsecond\nline");
  assert.throws(() => core.parseEnv('KEY="unfinished'), /quoted/);
  assert.throws(() => core.parseEnv("KEY=a\nnot-an-assignment"), /line 2/);
});

test("round-trips UTF-8 Base64, handles URL-safe alphabet, and rejects invalid encodings", () => {
  const original = "\uFEFFHello, bench! 日本語 ☃";
  const encoded = core.encodeBase64(original);
  assert.equal(core.decodeBase64(encoded), original);
  assert.equal(core.decodeBase64(Buffer.from("❄?").toString("base64url")), "❄?");
  assert.equal(core.decodeBase64("SGVs\nbG8= "), "Hello");
  assert.throws(() => core.decodeBase64("SGVsbG9="), /padding bits/);
  assert.throws(() => core.decodeBase64("/w=="), TypeError);
  assert.throws(() => core.decodeBase64("A==="), /Invalid/);
});

test("counts Unicode text and produces a readable slug", () => {
  assert.deepEqual(core.textStats("Hello ☃\r\nworld"), { words: 3, characters: 14, lines: 2 });
  assert.deepEqual(core.textStats(""), { words: 0, characters: 0, lines: 0 });
  assert.equal(core.slugify("  Café & Déjà vu!  "), "cafe-deja-vu");
  assert.equal(core.slugify("新しい 話"), "新しい-話");
});

test("detector false positives from strict review stay plain text or Base64", () => {
  assert.equal(core.detect("1 2 3 4 5").type, "text"); // five bare numbers, not cron
  assert.equal(core.detect("QQ==").type, "base64");
  assert.equal(core.detect("iVBORw0KGgo=").type, "base64"); // PNG header, not .env
  assert.equal(core.detect("x = 5").type, "text");
  assert.equal(core.detect("E = mc^2").type, "text");
  assert.equal(core.detect("a=1&b=2").type, "text"); // query string, not .env
  assert.equal(core.detect("Hello, world\nHow are you, friend").type, "text"); // prose, not CSV
  assert.equal(core.detect("5551234567").type, "text"); // phone-like ID, not timestamp
  assert.equal(core.detect("*/15 9-17 * * MON-FRI").type, "cron");
  assert.equal(core.detect("1767225600000").type, "timestamp");
  assert.equal(core.detect("PORT=3000").type, "env");
  assert.equal(core.parseEnv("DB=postgres://u:pa#ss@h/db")[0].value, "postgres://u:pa#ss@h/db");
  assert.equal(core.parseEnv("A=1 # comment")[0].value, "1");
});
