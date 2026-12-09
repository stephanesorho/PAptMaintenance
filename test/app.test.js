// Starts the app on a throwaway MongoDB and goes through every page and action.
// Run with: npm test
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { MongoClient } = require("mongodb");

const PORT = 3123;
const base = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let cookie = ""; // the manager sign-in, once signed in
const get = (url) => fetch(base + url, { redirect: "manual", headers: { Cookie: cookie } });
const post = (url, body = {}) =>
  fetch(base + url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
    body: new URLSearchParams(body).toString(),
    redirect: "manual",
  });
const page = async (url) => (await get(url)).text();
const location = (r) => decodeURIComponent((r.headers.get("location") || "").split("+").join(" "));
const rowCount = (html) => (html.match(/<th scope="row"[^>]*>/g) || []).length;
const showing = (html) => (html.match(/Showing [^<]*/) || [""])[0];

let mongo, app, log = "";
let tenantId, requestId;

before(async () => {
  mongo = await MongoMemoryServer.create();
  // An old database without the sample version: the app should replace it with the 50-tenant sample
  const c = await new MongoClient(mongo.getUri()).connect();
  await c.db("aptMaintenance").collection("tenants").insertMany(
    Array.from({ length: 100 }, (_, i) => ({ user_id: i + 1, name: "Old " + i, apt_number: 1, email: "o@x" }))
  );
  await c.close();

  app = spawn(process.execPath, [path.join(__dirname, "..", "bin", "www")], {
    // SAMPLE_CHECK_MS=0: check on every page whether the weekly reset is due
    env: { ...process.env, PORT: String(PORT), MONGO_URL: mongo.getUri(), REDIS_URL: "", NODE_ENV: "production", SAMPLE_CHECK_MS: "0" },
  });
  app.stdout.on("data", (d) => (log += d));
  app.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 200 && !/Loaded \d+ sample tenants/.test(log); i++) await sleep(100);
});

after(async () => {
  app?.kill();
  await mongo?.stop();
});

test("health and home page", async () => {
  const health = await (await get("/health")).json();
  assert.equal(health.mongo, "connected");
  const html = await page("/");
  const stats = [...html.matchAll(/stat-value">(\d+)</g)].map((m) => m[1]);
  assert.deepEqual(stats, ["50", "9", "5"]);
});

test("tenants are shown 10 per page", async () => {
  let html = await page("/tenants");
  assert.equal(rowCount(html), 10);
  assert.equal(showing(html), "Showing 1–10 of 50");
  assert.match(html, /href="\/tenants\?page=5"/);
  assert.doesNotMatch(html, /page=6/);
  html = await page("/tenants?page=5");
  assert.equal(showing(html), "Showing 41–50 of 50");
  html = await page("/tenants?page=99");
  assert.equal(showing(html), "Showing 41–50 of 50", "a page past the end shows the last one");
});

test("tenant search covers every page", async () => {
  let html = await page("/tenants?q=diane");
  assert.match(html, /Diane-marie Meads/);
  assert.equal(showing(html), "Showing 1–1 of 1");
  html = await page("/tenants?q=2");
  const units = [...html.matchAll(/data-unit="(\d+)"/g)].map((m) => m[1]);
  assert.ok(units.length && units.every((u) => u.startsWith("2")), "digits search by unit number");
  html = await page("/tenants?q=" + encodeURIComponent("(.*"));
  assert.match(html, /No tenant matches your search/);
});

test("visitors can look but not change anything", async () => {
  let html = await page("/tenants");
  assert.match(html, /View only/);
  assert.doesNotMatch(html, /data-bs-target="#confirm-delete"/);
  let r = await get("/users/create");
  assert.equal(location(r), "/login?next=/users/create");
  r = await post("/users/1/delete", {});
  assert.ok(location(r).startsWith("/login"));
  assert.match(await page("/tenants?q=meads"), /Diane-marie Meads/, "nothing was deleted");
  r = await post("/requests/create", { user_id: "1", title: "Sneaky", priority: "low" });
  assert.ok(location(r).startsWith("/login"));
});

test("manager sign-in", async () => {
  const html = await page("/login?next=/tenants");
  assert.match(html, /<h1>Sign in<\/h1>/);
  assert.doesNotMatch(html, /Repairs2026|demo/i, "the sign-in details are only in the README");
  let r = await post("/login", { email: "building.manager@example.com", password: "wrong", next: "/tenants" });
  assert.equal(r.status, 401);
  r = await post("/login", { email: "building.manager@example.com", password: "Repairs2026!", next: "https://example.com" });
  assert.equal(location(r), "/", "never sends you to another site");
  r = await post("/login", { email: " Building.Manager@Example.com ", password: "Repairs2026!", next: "/tenants?page=2" });
  assert.equal(location(r), "/tenants?page=2");
  cookie = r.headers.get("set-cookie").split(";")[0];
  const signedIn = await page("/tenants");
  assert.match(signedIn, /data-bs-target="#confirm-delete"/);
  assert.match(signedIn, /Sign out/);
});

test("create and edit a tenant", async () => {
  let r = await post("/users/create", { name: "Test Tenant", apt_number: "501", phone: "(212) 555-0199", email: "t@example.com" });
  assert.equal(r.status, 302);
  assert.ok(location(r).startsWith("/tenants?page=6&"), "new tenants open on the last page");
  const html = await page("/tenants?page=6");
  tenantId = (html.match(/#<\/span>(\d+)<\/th>\s*<td[^>]*>Test Tenant</) || [])[1];
  assert.ok(tenantId);

  r = await post(`/users/${tenantId}/edit?page=6`, { name: "Test Tenant B", apt_number: "502", phone: "(212) 555-0199", email: "b@example.com" });
  const edited = await r.text();
  assert.match(edited, /Tenant updated/);
  assert.match(edited, /href="\/tenants\?page=6"/, "Back returns to the same page");
});

test("requests: create, filter, sort and page", async () => {
  let html = await page("/requests");
  assert.equal(rowCount(html), 10);
  assert.match(html, /\(10 cached\)/);

  let r = await post("/requests/create", { user_id: tenantId, title: "Leaking sink", priority: "high" });
  requestId = (location(r).match(/Request (\d+) created/) || [])[1];
  assert.ok(location(r).startsWith("/requests?page=2&"), "new requests open on the last page");
  html = await page("/requests?page=2");
  assert.match(html, /Leaking sink/);
  assert.equal(showing(html), "Showing 11–11 of 11");

  r = await post("/requests/create", { user_id: tenantId, title: "Second", priority: "low" });
  assert.match(await r.text(), /already has an open request/);

  html = await page("/requests?priority=high");
  const priorities = [...html.matchAll(/data-label="Priority"><span[^>]*>(\w+)</g)].map((m) => m[1]);
  assert.ok(priorities.length && priorities.every((p) => p === "high"));
  assert.match(html, /Clear<\/a>/);

  html = await page("/requests?status=Completed&priority=high");
  const statuses = [...html.matchAll(/data-label="Status"><span[^>]*>([\w-]+)</g)].map((m) => m[1]);
  assert.ok(statuses.every((s) => s === "Completed"));

  html = await page("/requests?sort=priority");
  const sorted = [...html.matchAll(/data-label="Priority"><span[^>]*>(\w+)</g)].map((m) => m[1]);
  const rank = { high: 0, medium: 1, low: 2 };
  assert.deepEqual(sorted, [...sorted].sort((a, b) => rank[a] - rank[b]));

  html = await page("/requests?sort=newest");
  assert.equal((html.match(/#<\/span>(\d+)</) || [])[1], requestId, "newest first");

  html = await page("/requests?status=Nonsense&sort=nonsense");
  assert.equal(rowCount(html), 10, "unknown filters are ignored");

  html = await page("/requests?priority=high&sort=newest");
  assert.match(html, new RegExp(`/requests/\\d+/edit\\?priority=high&amp;sort=newest`), "Edit keeps the filters");
});

test("request history", async () => {
  let html = await page(`/requests/${requestId}/edit`);
  assert.match(html, /Opened with <strong>high<\/strong> priority/);
  let r = await post(`/requests/${requestId}/edit`, { title: "Leaking sink", priority: "medium", status: "In-Progress" });
  html = await r.text();
  assert.match(html, /Request updated/);
  assert.match(html, /Status changed to <strong>In-Progress<\/strong>/);
  assert.match(html, /Priority changed to <strong>medium<\/strong>/);
  r = await post(`/requests/${requestId}/edit`, { title: "Leaking sink", priority: "medium", status: "Completed" });
  html = await r.text();
  assert.match(html, /Marked <strong>Completed<\/strong>/);
  assert.match(html, /Done in 1 day/);
  const items = (html.match(/<li class="tl-/g) || []).length;
  r = await post(`/requests/${requestId}/edit`, { title: "Leaking sink", priority: "medium", status: "Completed" });
  assert.equal(((await r.text()).match(/<li class="tl-/g) || []).length, items, "saving without changes adds nothing");
  html = await page("/requests?status=Completed");
  assert.match(html, /class="opened">Opened <time datetime=/);
  html = await page("/requests/1/edit");
  assert.match(html, /Opened with/, "sample requests have a history too");
});

test("delete a request after confirming", async () => {
  let r = await get(`/requests/${requestId}/delete`);
  assert.equal(r.status, 404, "a plain link cannot delete");
  r = await post(`/requests/${requestId}/delete`, { priority: "medium" });
  assert.equal(location(r), "/requests?priority=medium&type=success&msg=Request deleted");
});

test("delete a tenant, undo, then the undo runs out", async () => {
  let r = await get(`/users/${tenantId}/delete`);
  assert.equal(r.status, 404, "a plain link cannot delete");

  r = await post(`/users/${tenantId}/delete`, { page: "6" });
  assert.equal(location(r), `/tenants?page=6&deleted=${tenantId}`);
  let html = await page(location(r));
  assert.match(html, new RegExp(`/users/${tenantId}/restore`));
  assert.equal(showing(html), "Showing 41–50 of 50", "the emptied last page falls back to the one before");

  r = await post(`/users/${tenantId}/restore`, { page: "5" });
  assert.ok(location(r).includes("Tenant Test Tenant B restored"));
  assert.match(await page("/tenants?page=6"), />Test Tenant B</);

  await post(`/users/${tenantId}/delete`, {});
  await sleep(8500);
  html = await page(`/tenants?deleted=${tenantId}`);
  assert.doesNotMatch(html, /\/restore/);
  assert.match(html, /Tenant deleted/);
  r = await post(`/users/${tenantId}/restore`, {});
  assert.match(location(r), /Too late to undo/);
});

test("sign out", async () => {
  const r = await post("/logout", { next: "/tenants" });
  assert.equal(location(r), "/tenants");
  assert.match(r.headers.get("set-cookie"), /^manager=.*Expires=Thu, 01 Jan 1970/, "the sign-in cookie is removed");
  cookie = "";
  assert.match(await page("/tenants"), /View only/);
});

test("sample data comes back after a week", async () => {
  // Visitors' changes stay while the sample is less than a week old
  const c = await new MongoClient(mongo.getUri()).connect();
  const meta = c.db("aptMaintenance").collection("meta");
  await c.db("aptMaintenance").collection("tenants").insertOne({ user_id: 999, name: "Visitor Change", apt_number: 9, email: "v@example.com" });
  await meta.updateOne({ _id: "sample" }, { $set: { at: new Date(Date.now() - 6 * 24 * 3600 * 1000) } });
  assert.match(await page("/tenants?q=visitor"), /Visitor Change/, "6 days old: kept");
  await meta.updateOne({ _id: "sample" }, { $set: { at: new Date(Date.now() - 7 * 24 * 3600 * 1000 - 1000) } });
  const html = await page("/tenants");
  assert.equal(showing(html), "Showing 1–10 of 50", "a week old: back to the 50 samples");
  assert.doesNotMatch(await page("/tenants?q=visitor"), /Visitor Change/);
  const { at } = await meta.findOne({ _id: "sample" });
  assert.ok(Date.now() - at < 60 * 1000, "the next week starts now");
  await c.close();
});

test("unknown page", async () => {
  assert.equal((await get("/does-not-exist")).status, 404);
});
