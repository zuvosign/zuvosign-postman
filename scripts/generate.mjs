#!/usr/bin/env node
/**
 * Makes the ZuvoSign Postman collection and its environments from the OpenAPI document.
 *
 *   node scripts/generate.mjs            write collection/ and environments/ from openapi.json
 *   node scripts/generate.mjs --check    fail when the committed files differ (tests and CI)
 *   node scripts/generate.mjs --refresh  copy the API's current OpenAPI document here first (inside the ZuvoSign repository)
 *
 * The collection has two parts:
 *   "Run in order"  a walk through the API in test mode that a person or Newman runs top to bottom: every request
 *                   saves the ids the next ones need and checks its own answer.
 *   one folder per tag   every operation of the reference, with an example body and saved example answers (one
 *                   success and one error), made from the schemas.
 * No key is ever written into a file: the key is the environment's secret variable api_key, empty.
 * The output is deterministic: no dates, no random ids; the same input gives the same bytes.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SPEC = path.join(here, "openapi.json");
const API_SPEC = path.resolve(here, "../../web/lib/devdocs/openapi.json");
const args = new Set(process.argv.slice(2));
if (args.has("--refresh")) {
  if (!fs.existsSync(API_SPEC)) throw new Error("--refresh works only inside the ZuvoSign repository.");
  fs.copyFileSync(API_SPEC, SPEC);
}
const doc = JSON.parse(fs.readFileSync(SPEC, "utf8"));

// ---- an invented one page PDF, made here so the collection runs without a file ------------------------------------
export function samplePdf() {
  const text = "BT /F1 20 Tf 72 720 Td (Sample service agreement) Tj 0 -32 Td /F1 12 Tf (Northwind Studio and Lena Ortiz. Invented for testing.) Tj ET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offs = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
const PDF_B64 = samplePdf().toString("base64");

// ---- examples from schemas ----------------------------------------------------------------------------------------
const deref = (s) => {
  let x = s;
  while (x && x.$ref) x = x.$ref.split("/").slice(1).reduce((o, k) => o[k], doc);
  return x;
};
const ID_PREFIX = { envelope: "env", recipient: "rcp", template: "tpl", webhook_endpoint: "we", webhook_delivery: "whd", event: "evt" };
function idLike(name, pattern) {
  const p = /\^([a-z]+)_\[0-9a-f\]\{32\}\$/.exec(pattern ?? "")?.[1];
  const prefix = p ?? (name === "id" ? null : ID_PREFIX[name.replace(/_id$/, "")]);
  return prefix ? `${prefix}_${crypto.createHash("sha256").update(name).digest("hex").slice(0, 32)}` : null;
}
const STRINGS = {
  title: "Service agreement for Northwind Studio",
  name: "Lena Ortiz",
  email: "lena.ortiz@example.com",
  company: "Northwind Studio",
  message: "Please read and sign the agreement. Thank you.",
  subject: "Please sign: Service agreement",
  reason: "Wrong start date, a new version follows",
  file_name: "service-agreement.pdf",
  url: "https://hooks.example.com/zuvosign",
  description: "Orders system",
  external_id: "NW-2027-014",
  label: "Client",
  send_zone: "Europe/Berlin",
  request_id: "req_7Qk2pX9mLs4dWb1nZt8v",
  doc_url: "https://zuvosign.com/developers/docs/errors",
  type: "invalid_request_error",
};
const FIXED_TIME = "2027-01-15T09:30:00Z";
export function sample(schema, name = "", depth = 0) {
  const s = deref(schema) ?? {};
  if (depth > 8) return null;
  if (s.example !== undefined) return s.example;
  if (s.const !== undefined) return s.const;
  if (s.default !== undefined && typeof s.default !== "object") return s.default;
  if (s.enum) return s.enum[0];
  if (s.anyOf || s.oneOf) {
    const alts = (s.anyOf ?? s.oneOf).map(deref).filter((a) => a.type !== "null");
    return sample(alts[0] ?? {}, name, depth + 1);
  }
  if (s.allOf) return Object.assign({}, ...s.allOf.map((a) => sample(a, name, depth + 1)));
  const type = Array.isArray(s.type) ? s.type.find((t) => t !== "null") : s.type;
  if (type === "object" || s.properties) {
    const o = {};
    for (const [k, v] of Object.entries(s.properties ?? {})) o[k] = sample(v, k, depth + 1);
    if (!s.properties && s.additionalProperties) o.key = sample(s.additionalProperties, "value", depth + 1);
    return o;
  }
  if (type === "array") {
    const item = sample(s.items ?? {}, name.replace(/s$/, ""), depth + 1);
    return item === null || item === undefined ? [] : [item];
  }
  if (type === "integer" || type === "number") return s.minimum !== undefined && s.minimum > 0 ? s.minimum : name === "page" ? 1 : name.includes("count") ? 1 : 0;
  if (type === "boolean") return false;
  if (type === "string") {
    if (s.format === "date-time" || /(_at|_after|_before)$/.test(name)) return FIXED_TIME;
    if (name === "content_base64") return "JVBERi0xLjQK...";
    const id = idLike(name, s.pattern);
    if (id) return id;
    if (name === "id") return "env_" + crypto.createHash("sha256").update("id").digest("hex").slice(0, 32);
    if (name === "sha256" || name === "signed_sha256") return crypto.createHash("sha256").update(name).digest("hex");
    return STRINGS[name] ?? (s.minLength > 0 ? name || "text" : name || "");
  }
  return null;
}
/** A request body: the required properties, plus the optional ones the reader most often needs. */
function sampleBody(schema) {
  const s = deref(schema);
  if (!s?.properties) return sample(s);
  const keep = new Set([...(s.required ?? []), ...Object.keys(s.properties).filter((k) => ["title", "message", "name", "email", "reason", "description"].includes(k))]);
  const o = {};
  for (const [k, v] of Object.entries(s.properties)) if (keep.has(k)) o[k] = sample(v, k);
  return o;
}

// ---- the collection ----------------------------------------------------------------------------------------------
const VAR_FOR = { envelopes: "envelope_id", templates: "template_id", "webhook-endpoints": "webhook_endpoint_id", "webhook-deliveries": "delivery_id", contacts: "contact_id" };
function urlOf(p, query = []) {
  const parts = p.replace(/^\//, "").split("/");
  const segs = parts.map((x, i) => {
    const m = /^\{(\w+)\}$/.exec(x);
    if (!m) return x;
    if (m[1] === "id") return `{{${VAR_FOR[parts[i - 1]] ?? "id"}}}`;
    if (m[1] === "index") return "0";
    return `{{${m[1]}}}`;
  });
  const q = query.map(([k, v, disabled, description]) => ({ key: k, value: String(v), ...(disabled ? { disabled: true } : {}), ...(description ? { description } : {}) }));
  const qs = q.filter((x) => !x.disabled).map((x) => `${x.key}=${x.value}`).join("&");
  return { raw: `{{base_url}}/${segs.join("/")}${qs ? `?${qs}` : ""}`, host: ["{{base_url}}"], path: segs, ...(q.length ? { query: q } : {}) };
}
const jsonBody = (v) => ({ mode: "raw", raw: JSON.stringify(v, null, 2), options: { raw: { language: "json" } } });
const headers = (method, body) => [
  ...(body ? [{ key: "Content-Type", value: "application/json" }] : []),
  ...(method !== "GET" ? [{ key: "Idempotency-Key", value: "{{$guid}}", description: "Makes a retry safe: the same key and body give the stored answer for 24 hours." }] : []),
];

function examplesFor(op, request) {
  const out = [];
  const ok = Object.keys(op.responses).find((c) => /^2/.test(c));
  if (ok) {
    const r = deref(op.responses[ok]);
    const js = r.content?.["application/json"]?.schema;
    const isFile = !js && r.content;
    out.push({
      name: `${ok} ${r.description?.replace(/\.$/, "") ?? "OK"}`,
      originalRequest: request,
      status: ok === "201" ? "Created" : "OK",
      code: Number(ok),
      _postman_previewlanguage: isFile ? "text" : "json",
      header: [{ key: "Content-Type", value: isFile ? Object.keys(r.content)[0] : "application/json" }, { key: "Request-Id", value: "req_7Qk2pX9mLs4dWb1nZt8v" }, { key: "ZuvoSign-Mode", value: "test" }],
      body: isFile ? "(the file's bytes)" : JSON.stringify(sample(js), null, 2),
    });
  }
  const errCode = ["404", "400", "409", "401"].find((c) => op.responses[c]);
  if (errCode) {
    const r = deref(op.responses[errCode]);
    const e = sample(r.content["application/json"].schema);
    const MSG = { 404: ["invalid_request_error", "resource_missing", "No envelope with that id in test mode.", "id"], 400: ["invalid_request_error", "parameter_invalid", "title: String must contain at least 1 character(s)", "title"], 409: ["invalid_request_error", "state_conflict", "The envelope is not a draft any more.", null], 401: ["authentication_error", "invalid_api_key", "The API key is not valid.", null] }[errCode];
    Object.assign(e.error, { type: MSG[0], code: MSG[1], message: MSG[2], param: MSG[3] });
    out.push({ name: `${errCode} ${r.description?.split(/[.,]/)[0] ?? "Error"}`, originalRequest: request, status: "Error", code: Number(errCode), _postman_previewlanguage: "json", header: [{ key: "Content-Type", value: "application/json" }, { key: "Request-Id", value: "req_7Qk2pX9mLs4dWb1nZt8v" }], body: JSON.stringify(e, null, 2) });
  }
  return out;
}

function referenceFolders() {
  const byTag = new Map();
  for (const [p, ops] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(ops)) {
      const js = op.requestBody?.content?.["application/json"]?.schema;
      let body = js ? sampleBody(js) : undefined;
      if (body && "content_base64" in body) body.content_base64 = "{{pdf_base64}}";
      if (body && Array.isArray(body.documents)) body.documents = [{ file_name: "service-agreement.pdf", content_base64: "{{pdf_base64}}" }];
      const query = (op.parameters ?? []).filter((x) => x.in === "query").map((x) => [x.name, sample(x.schema, x.name) ?? "", !x.required, x.description ?? deref(x.schema)?.description]);
      const request = {
        method: method.toUpperCase(),
        header: headers(method.toUpperCase(), body),
        url: urlOf(p, query),
        ...(body ? { body: jsonBody(body) } : {}),
        description: [op.description ?? op.summary, op["x-per-account"] ? "Turned on per account: ask us if you need it." : ""].filter(Boolean).join("\n\n"),
      };
      const item = { name: op.summary, request, response: examplesFor(op, request) };
      const tag = op.tags?.[0] ?? "Other";
      byTag.set(tag, [...(byTag.get(tag) ?? []), item]);
    }
  }
  return [...byTag].map(([name, item]) => ({ name, item }));
}

// The walk. Each step: [name, method, path, body?, expected status, test lines, query?]
const T = (lines) => ({ listen: "test", script: { type: "text/javascript", exec: lines } });
const status = (n) => `pm.test("answers ${n}", () => pm.response.to.have.status(${n}));`;
const obj = (o) => `pm.test("is a ${o}", () => pm.expect(pm.response.json().object).to.eql("${o}"));`;
const save = (name, expr) => `pm.collectionVariables.set("${name}", ${expr});`;
const RUN = [
  ["Check the key: usage this month", "GET", "/v1/usage", null, 200, [obj("usage"), `pm.test("is a test key", () => pm.expect(pm.response.json().mode).to.eql("test"));`]],
  ["Make a draft with a PDF and one signer", "POST", "/v1/envelopes", { title: "Service agreement for Northwind Studio", message: "Please read and sign the agreement. Thank you.", external_id: "postman-run", metadata: { source: "postman" }, documents: [{ file_name: "service-agreement.pdf", content_base64: "{{pdf_base64}}" }], recipients: [{ name: "Lena Ortiz", email: "lena.ortiz@example.com" }] }, 201, [obj("envelope"), `pm.test("is a draft", () => pm.expect(pm.response.json().status).to.eql("draft"));`, save("envelope_id", "pm.response.json().id"), save("recipient_id", "pm.response.json().recipients[0].id")]],
  ["Read the draft", "GET", "/v1/envelopes/{id}", null, 200, [obj("envelope"), `pm.test("same id", () => pm.expect(pm.response.json().id).to.eql(pm.collectionVariables.get("envelope_id")));`]],
  ["Change the title", "PATCH", "/v1/envelopes/{id}", { title: "Service agreement 2027 for Northwind Studio" }, 200, [`pm.test("new title", () => pm.expect(pm.response.json().title).to.eql("Service agreement 2027 for Northwind Studio"));`]],
  ["List envelopes by your own reference", "GET", "/v1/envelopes", null, 200, [obj("list"), `pm.test("finds the draft", () => pm.expect(pm.response.json().data.map((e) => e.id)).to.include(pm.collectionVariables.get("envelope_id")));`], [["external_id", "postman-run"], ["limit", 10]]],
  ["Add a second document", "POST", "/v1/envelopes/{id}/documents", { file_name: "price-list.pdf", content_base64: "{{pdf_base64}}" }, 201, [`pm.test("two documents", () => pm.expect(pm.response.json().documents.length).to.eql(2));`]],
  ["Take the second document out", "DELETE", "/v1/envelopes/{id}/documents/1", null, 200, [`pm.test("one document", () => pm.expect(pm.response.json().documents.length).to.eql(1));`]],
  ["Add a person who gets a copy", "POST", "/v1/envelopes/{id}/recipients", { name: "Tomas Novak", email: "tomas.novak@example.com", role: "cc" }, 201, [save("cc_id", "pm.response.json().recipients.find((r) => r.role === 'cc').id")]],
  ["Change that person's name", "PATCH", "/v1/envelopes/{id}/recipients/{cc_id}", { name: "Tomas Novak (finance)" }, 200, [`pm.test("renamed", () => pm.expect(pm.response.json().recipients.some((r) => r.name === "Tomas Novak (finance)")).to.be.true);`]],
  ["Remove that person", "DELETE", "/v1/envelopes/{id}/recipients/{cc_id}", null, 200, [`pm.test("one person left", () => pm.expect(pm.response.json().recipients.length).to.eql(1));`]],
  ["Place a signature and the date", "PUT", "/v1/envelopes/{id}/fields", { fields: [{ recipient_id: "{{recipient_id}}", type: "signature", page: 1, x: 72, y: 120, width: 180, height: 44 }, { recipient_id: "{{recipient_id}}", type: "date", page: 1, x: 72, y: 96, width: 120, height: 18 }] }, 200, [`pm.test("two fields", () => pm.expect(pm.response.json().fields.length).to.eql(2));`]],
  ["Download the original", "GET", "/v1/envelopes/{id}/download", null, 200, [`pm.test("is a PDF", () => pm.expect(pm.response.text().slice(0, 5)).to.eql("%PDF-"));`], [["file", "original"]]],
  ["Save the draft as a template", "POST", "/v1/templates", { envelope_id: "{{envelope_id}}", name: "Service agreement (Postman)" }, 201, [save("template_id", "pm.response.json().id")]],
  ["List templates", "GET", "/v1/templates", null, 200, [obj("list")]],
  ["Read the template", "GET", "/v1/templates/{id}", null, 200, [obj("template")]],
  ["Send it", "POST", "/v1/envelopes/{id}/send", null, 200, [`pm.test("is sent", () => pm.expect(pm.response.json().status).to.eql("sent"));`]],
  ["Its history", "GET", "/v1/envelopes/{id}/events", null, 200, [obj("list")]],
  ["Remind the signer", "POST", "/v1/envelopes/{id}/remind", {}, 200, []],
  ["Test mode inbox: the mail it sent", "GET", "/v1/test/mail", null, 200, [obj("list"), `pm.test("an invitation was kept", () => pm.expect(pm.response.json().data.length).to.be.above(0));`], [["limit", 5]]],
  ["Revoke it", "POST", "/v1/envelopes/{id}/void", { reason: "Wrong start date, a new version follows" }, 200, [`pm.test("is voided", () => pm.expect(pm.response.json().status).to.eql("voided"));`]],
  ["Delete it", "DELETE", "/v1/envelopes/{id}", null, 200, [`pm.test("deleted", () => pm.expect(pm.response.json().deleted).to.be.true);`]],
  ["Verify a PDF", "POST", "/v1/verify", { file_name: "service-agreement.pdf", content_base64: "{{pdf_base64}}" }, 200, [obj("verification")]],
  ["Add a contact", "POST", "/v1/contacts", { name: "Ana Silva", email: "ana.silva@example.com", company: "Northwind Studio" }, 201, [save("contact_id", "pm.response.json().id")]],
  ["List contacts", "GET", "/v1/contacts", null, 200, [obj("list")]],
  ["Delete the contact", "DELETE", "/v1/contacts/{id}", null, 200, []],
  ["Your brand", "GET", "/v1/brand", null, 200, []],
  ["Add a webhook endpoint", "POST", "/v1/webhook-endpoints", { url: "https://hooks.example.com/zuvosign", events: ["envelope.completed", "envelope.declined"], description: "Orders system" }, 201, [obj("webhook_endpoint"), save("webhook_endpoint_id", "pm.response.json().id"), `pm.test("gives the signing secret once", () => pm.expect(pm.response.json().secret).to.match(/^whsec_/));`]],
  ["List webhook endpoints", "GET", "/v1/webhook-endpoints", null, 200, [obj("list")]],
  ["Read the webhook endpoint", "GET", "/v1/webhook-endpoints/{id}", null, 200, [obj("webhook_endpoint")]],
  ["Change its events", "PATCH", "/v1/webhook-endpoints/{id}", { events: ["*"] }, 200, []],
  ["Send it a test event", "POST", "/v1/webhook-endpoints/{id}/test", null, 200, []],
  ["Its deliveries", "GET", "/v1/webhook-endpoints/{id}/deliveries", null, 200, [obj("list")]],
  ["Roll its secret", "POST", "/v1/webhook-endpoints/{id}/roll-secret", {}, 200, []],
  ["Delete the webhook endpoint", "DELETE", "/v1/webhook-endpoints/{id}", null, 200, []],
  ["Move the test clock 72 hours", "POST", "/v1/test/clock", { hours: 72 }, 200, []],
];
function runFolder() {
  return {
    name: "Run in order",
    description: "A walk through the API in test mode. Run the folder top to bottom (Run folder, or Newman with --folder \"Run in order\"): each request saves the ids the next ones need and checks its answer. Only invented people at example.com; nobody is emailed in test mode.",
    item: RUN.map(([name, method, p, body, code, lines, query = []]) => {
      const pp = p.replace("/{cc_id}", "/{{cc_id}}");
      const u = urlOf(pp, query.map(([k, v]) => [k, v]));
      // urlOf maps {id} by resource; {{cc_id}} stays as it is.
      const request = { method, header: headers(method, body), url: u, ...(body ? { body: jsonBody(body) } : {}) };
      return { name, event: [T([status(code), ...lines])], request };
    }),
  };
}

const collection = {
  info: {
    _postman_id: "5d0a6f1e-6c41-4f0e-9a8e-2b7c3d9e4f10",
    name: "ZuvoSign API",
    description: `${doc.info.description}\n\nStart with "Run in order" and a test key (zs_test_): test mode emails nobody, and an address with +sign, +decline or +bounce before the @ acts by itself. Put your key in the environment's secret variable api_key; never in the collection.\n\nReference: https://zuvosign.com/developers/docs. API version ${doc.info.version}. Made from the OpenAPI document.`,
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  auth: { type: "bearer", bearer: [{ key: "token", value: "{{api_key}}", type: "string" }] },
  event: [
    {
      listen: "prerequest",
      script: {
        type: "text/javascript",
        exec: [
          "// Stop before sending when there is no key, and never send a live key from the walk by mistake.",
          'const key = pm.variables.get("api_key");',
          'if (!key) throw new Error("Set api_key in your environment (a test key, zs_test_...).");',
          'if (key.startsWith("zs_live_") && pm.variables.get("allow_live") !== "true") throw new Error("This is a live key. Set allow_live to true in the environment when you mean it.");',
        ],
      },
    },
  ],
  variable: [
    { key: "base_url", value: "https://api.zuvosign.com" },
    { key: "pdf_base64", value: PDF_B64, description: "An invented one page PDF. Replace it with your own file's base64 to try your document." },
    ...["envelope_id", "recipient_id", "cc_id", "template_id", "webhook_endpoint_id", "delivery_id", "contact_id"].map((k) => ({ key: k, value: "" })),
  ],
  item: [runFolder(), ...referenceFolders()],
};

const environment = (name, base, id) => ({
  id,
  name,
  values: [
    { key: "base_url", value: base, type: "default", enabled: true },
    { key: "api_key", value: "", type: "secret", enabled: true },
    { key: "allow_live", value: "false", type: "default", enabled: true },
  ],
  _postman_variable_scope: "environment",
});
// Fixed environment ids (made up once, so the files stay the same on every run). Not secrets.
const envId = (n) => `8b1c2d3e-4f50-4a61-8b72-9c83d4e5f60${n}`;
const FILES = {
  "collection/zuvosign.postman_collection.json": collection,
  "environments/zuvosign.postman_environment.json": environment("ZuvoSign", "https://api.zuvosign.com", envId(1)),
  "environments/zuvosign-local.postman_environment.json": environment("ZuvoSign local test server", "http://localhost:4000", envId(2)),
};
let stale = 0;
for (const [rel, v] of Object.entries(FILES)) {
  const text = `${JSON.stringify(v, null, 2)}\n`;
  const f = path.join(here, rel);
  if (args.has("--check")) {
    if (!fs.existsSync(f) || fs.readFileSync(f, "utf8") !== text) {
      console.error(`${rel} is out of date: run node scripts/generate.mjs`);
      stale++;
    }
  } else {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
}
if (stale) process.exit(1);
if (!args.has("--check")) console.log(`Wrote ${Object.keys(FILES).length} files: ${collection.item.length - 1} reference folders, ${collection.item.slice(1).reduce((n, f) => n + f.item.length, 0)} operations, ${RUN.length} steps in "Run in order".`);
