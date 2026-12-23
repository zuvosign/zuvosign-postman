// Checks on the generated collection and environments: the official Postman collection schema (v2.1.0, vendored),
// every operation of the OpenAPI document present once with examples, no secret anywhere, fresh and deterministic.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import Ajv from "ajv-draft-04";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));
const col = read("collection/zuvosign.postman_collection.json");
const spec = read("openapi.json");
const envs = ["environments/zuvosign.postman_environment.json", "environments/zuvosign-local.postman_environment.json"].map(read);

test("the files are fresh: generate --check passes", () => {
  execFileSync(process.execPath, [path.join(root, "scripts/generate.mjs"), "--check"], { stdio: "pipe" });
});

test("the collection is valid against Postman's collection schema v2.1.0", () => {
  const ajv = new Ajv({ strict: false, allErrors: true });
  const validate = ajv.compile(read("schemas/collection-v2.1.0.json"));
  const ok = validate(col);
  assert.ok(ok, JSON.stringify(validate.errors?.slice(0, 5), null, 2));
});

test("every operation of the OpenAPI document is in the reference once, each with a success and an error example", () => {
  const ops = [];
  for (const [p, m] of Object.entries(spec.paths)) for (const [method, op] of Object.entries(m)) ops.push({ method: method.toUpperCase(), p, op });
  const ref = col.item.slice(1).flatMap((f) => f.item);
  assert.equal(ref.length, ops.length);
  for (const { method, p, op } of ops) {
    const segs = p.replace(/^\//, "").split("/").length;
    const hits = ref.filter((i) => i.name === op.summary && i.request.method === method && i.request.url.path.length === segs);
    assert.equal(hits.length, 1, `${method} ${p}`);
    const ex = hits[0].response;
    assert.ok(ex.some((r) => r.code >= 200 && r.code < 300), `${method} ${p}: no success example`);
    assert.ok(ex.some((r) => r.code >= 400), `${method} ${p}: no error example`);
    for (const r of ex) if (r._postman_previewlanguage === "json") JSON.parse(r.body);
    if (op.requestBody?.content?.["application/json"]) assert.ok(hits[0].request.body?.raw, `${method} ${p}: no example body`);
  }
  assert.deepEqual(col.item.slice(1).map((f) => f.name), [...new Set(ops.map((o) => o.op.tags[0]))]);
});

test("the walk: every step has a status test, writes carry an Idempotency-Key, ids come from earlier steps", () => {
  const run = col.item[0];
  assert.equal(run.name, "Run in order");
  assert.ok(run.item.length >= 30);
  const saved = new Set(["base_url", "api_key", "pdf_base64"]);
  for (const step of run.item) {
    const tests = step.event.find((e) => e.listen === "test").script.exec.join("\n");
    assert.match(tests, /pm\.response\.to\.have\.status\(\d{3}\)/, step.name);
    if (step.request.method !== "GET") assert.ok(step.request.header.some((h) => h.key === "Idempotency-Key" && h.value === "{{$guid}}"), step.name);
    for (const v of JSON.stringify(step.request).matchAll(/\{\{(\w+)\}\}/g)) assert.ok(saved.has(v[1]), `${step.name} uses {{${v[1]}}} before a step saves it`);
    for (const m of tests.matchAll(/collectionVariables\.set\("(\w+)"/g)) saved.add(m[1]);
  }
  // Only invented addresses at example.com.
  for (const m of JSON.stringify(col).matchAll(/[\w.+-]+@([\w-]+\.)+\w+/g)) assert.match(m[0], /@example\.com$|^hello@zuvosign\.com$/, m[0]);
});

test("no key or secret in any file; the key is an empty secret variable in each environment", () => {
  for (const f of ["collection/zuvosign.postman_collection.json", ...["zuvosign", "zuvosign-local"].map((n) => `environments/${n}.postman_environment.json`)]) {
    const t = fs.readFileSync(path.join(root, f), "utf8");
    assert.doesNotMatch(t, /zs_(test|live)_[A-Za-z0-9]{12}_[A-Za-z0-9]{40}/, f);
    assert.doesNotMatch(t, /whsec_[A-Za-z0-9_-]{20,}/, f);
  }
  assert.deepEqual(col.auth, { type: "bearer", bearer: [{ key: "token", value: "{{api_key}}", type: "string" }] });
  for (const e of envs) {
    const k = e.values.find((v) => v.key === "api_key");
    assert.deepEqual(k, { key: "api_key", value: "", type: "secret", enabled: true });
    assert.equal(e.values.find((v) => v.key === "allow_live").value, "false");
  }
  assert.ok(!col.variable.some((v) => v.key === "api_key"), "the key belongs in the environment only");
  assert.equal(envs[0].values.find((v) => v.key === "base_url").value, "https://api.zuvosign.com");
});

test("the sample PDF is a real PDF and the output does not change between runs", () => {
  const b64 = col.variable.find((v) => v.key === "pdf_base64").value;
  const pdf = Buffer.from(b64, "base64").toString("latin1");
  assert.ok(pdf.startsWith("%PDF-1.4") && pdf.trimEnd().endsWith("%%EOF"));
  const xref = Number(/startxref\n(\d+)/.exec(pdf)[1]);
  assert.equal(pdf.slice(xref, xref + 4), "xref");
  const before = fs.readFileSync(path.join(root, "collection/zuvosign.postman_collection.json"), "utf8");
  execFileSync(process.execPath, [path.join(root, "scripts/generate.mjs")], { stdio: "pipe" });
  assert.equal(fs.readFileSync(path.join(root, "collection/zuvosign.postman_collection.json"), "utf8"), before);
});
