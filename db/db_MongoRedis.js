const fs = require("fs");
const path = require("path");
const { MongoClient } = require("mongodb");
const { createClient } = require("redis");

const MONGO_URL = process.env.MONGO_URL || "mongodb://localhost:27017";
const REDIS_URL = process.env.REDIS_URL || "";
const DB_NAME = process.env.DB_NAME || "aptMaintenance";
const COLLECTION_NAME = "tenants";
const REDIS_KEY = "request"; // hash: "request:<request_id>" -> title

// One MongoDB client shared by every query
const mongoClient = new MongoClient(MONGO_URL);
let tenantsPromise;

function tenants() {
  if (!tenantsPromise) {
    tenantsPromise = mongoClient
      .connect()
      .then((client) => client.db(DB_NAME).collection(COLLECTION_NAME))
      .catch((err) => {
        tenantsPromise = null;
        throw err;
      });
  }
  return tenantsPromise;
}

// Redis keeps the request titles in a hash.
// Without REDIS_URL (local development) a Map with the same calls is used instead.
let redisPromise;

function memoryHash() {
  const store = new Map();
  return {
    kind: "memory",
    async hSet(key, values) {
      if (!store.has(key)) store.set(key, new Map());
      for (const [field, value] of Object.entries(values)) store.get(key).set(field, String(value));
    },
    async hGetAll(key) {
      return Object.fromEntries(store.get(key) || []);
    },
    async hDel(key, field) {
      if (store.has(key)) store.get(key).delete(field);
    },
    async del(key) {
      store.delete(key);
    },
  };
}

function redis() {
  if (!redisPromise) {
    if (!REDIS_URL) {
      redisPromise = Promise.resolve(memoryHash());
    } else {
      const client = createClient({ url: REDIS_URL });
      client.on("error", (err) => console.log("Redis Client connection error " + err));
      redisPromise = client
        .connect()
        .then(() => Object.assign(client, { kind: "redis" }))
        .catch((err) => {
          redisPromise = null;
          throw err;
        });
    }
  }
  return redisPromise;
}

const requestKey = (request_id) => "request:" + request_id;

// Sample data: the first 50 tenants of aptMaintenance.json, 10 of them with an open request
const SAMPLE_TENANTS = 50;
const SAMPLE_REQUESTS = 10;
const SAMPLE_VERSION = 3; // bump to reload the sample data on the next start

// Made-up US numbers: 555-0100 to 555-0199 are set aside for fiction, so they never reach a real person
const AREA_CODES = ["212", "312", "415", "617", "206", "303", "512", "404", "702", "919"];
function fakePhone(user_id) {
  const area = AREA_CODES[user_id % AREA_CODES.length];
  return `(${area}) 555-01${String(user_id % 100).padStart(2, "0")}`;
}

// A believable history for a sample request: opened in the last few weeks, then moved along to its status
const DAY = 24 * 60 * 60 * 1000;
function sampleHistory(doc) {
  const id = doc.request.request_id;
  const opened = new Date(Date.now() - (3 + ((id * 7) % 25)) * DAY - id * 3600 * 1000);
  const priority = doc.maintenance.priority;
  const history = [{ at: opened, event: "opened", to: priority }];
  const status = doc.maintenance.status;
  let completed_at = null;
  if (status !== "Pending") history.push({ at: new Date(+opened + DAY + id * 1800 * 1000), event: "status", from: "Pending", to: "In-Progress" });
  if (status === "Completed") {
    completed_at = new Date(+opened + (2 + (id % 3)) * DAY);
    history.push({ at: completed_at, event: "status", from: "In-Progress", to: "Completed" });
  }
  return { opened_at: opened, completed_at, history };
}

function sampleTenants() {
  const file = path.join(__dirname, "..", "aptMaintenance.json");
  const docs = fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line))
    .sort((a, b) => a.user_id - b.user_id)
    .slice(0, SAMPLE_TENANTS);
  // Keep requests on 10 tenants spread across the list, numbered 1 to 10
  const withRequest = docs.filter((doc) => doc.request);
  const step = withRequest.length / SAMPLE_REQUESTS;
  const keep = new Set(Array.from({ length: SAMPLE_REQUESTS }, (_, i) => withRequest[Math.floor(i * step)]));
  let next = 1;
  for (const doc of docs) {
    if (keep.has(doc)) {
      doc.request.request_id = next++;
    } else {
      delete doc.request;
      delete doc.maintenance;
      delete doc.contractor;
    }
  }
  for (const doc of docs) doc.phone = doc.phone || fakePhone(doc.user_id);
  for (const doc of docs) if (doc.request) doc.maintenance = { ...doc.maintenance, ...sampleHistory(doc) };
  return docs;
}

// The sample data is put back once a week, so whatever visitors change does not stay.
// RESET_DAYS changes how often (0 turns it off).
const RESET_DAYS = process.env.RESET_DAYS === undefined ? 7 : Number(process.env.RESET_DAYS);

// Load the sample data the first time the app runs, when SAMPLE_VERSION changes, or when it is a week old
async function seedIfEmpty() {
  const users = await tenants();
  const meta = mongoClient.db(DB_NAME).collection("meta");
  const seeded = await meta.findOne({ _id: "sample" });
  const empty = (await users.estimatedDocumentCount()) === 0;
  if (seeded && !seeded.at) {
    // Loaded before resets existed: start the week from now
    await meta.updateOne({ _id: "sample" }, { $set: { at: new Date() } });
    seeded.at = new Date();
  }
  const stale = RESET_DAYS > 0 && seeded && Date.now() - seeded.at >= RESET_DAYS * DAY;
  if (!empty && seeded && seeded.version === SAMPLE_VERSION && !stale) {
    // Give tenants saved before the phone field existed a made-up number
    const missing = await users.find({ phone: { $exists: false } }).project({ user_id: 1 }).toArray();
    if (missing.length) {
      await users.bulkWrite(
        missing.map((u) => ({ updateOne: { filter: { _id: u._id }, update: { $set: { phone: fakePhone(u.user_id) } } } }))
      );
    }
    return 0;
  }
  const docs = sampleTenants();
  await users.deleteMany({});
  await users.insertMany(docs);
  await meta.updateOne({ _id: "sample" }, { $set: { version: SAMPLE_VERSION, at: new Date() } }, { upsert: true });
  await users.createIndex({ user_id: 1 }, { unique: true });
  await users.createIndex(
    { "request.request_id": 1 },
    { unique: true, partialFilterExpression: { "request.request_id": { $exists: true } } }
  );
  return docs.length;
}

// Checked as pages are opened (at most every 10 minutes), since a free host sleeps and timers do not run
const CHECK_MS = process.env.SAMPLE_CHECK_MS === undefined ? 10 * 60 * 1000 : Number(process.env.SAMPLE_CHECK_MS);
let lastCheck = Date.now(); // the start-up check in bin/www counts as the first one
let checking = null;
function resetIfDue() {
  if (checking) return checking;
  if (Date.now() - lastCheck < CHECK_MS) return Promise.resolve(0);
  lastCheck = Date.now();
  checking = seedIfEmpty()
    .then((count) => (count && console.log(`Sample data reset: ${count} tenants`), count))
    .catch((err) => (console.log("Could not check the sample data: " + err.message), 0))
    .finally(() => (checking = null));
  return checking;
}

async function nextId(field) {
  const users = await tenants();
  const [last] = await users
    .find({ [field]: { $exists: true } })
    .sort({ [field]: -1 })
    .limit(1)
    .toArray();
  const value = field.split(".").reduce((obj, key) => (obj ? obj[key] : undefined), last);
  return (value || 0) + 1;
}

// *********** USERS *********** //
async function getUsers() {
  const users = await tenants();
  return users
    .find({}, { projection: { user_id: 1, name: 1, apt_number: 1, email: 1, phone: 1 } })
    .sort({ user_id: 1 })
    .limit(500)
    .toArray();
}

// The tenants list is shown 10 at a time
const PER_PAGE = 10;

// Search by name (anywhere in it), or by unit number when only digits are typed
function tenantFilter(q) {
  if (!q) return {};
  if (/^\d+$/.test(q)) {
    return { $expr: { $regexMatch: { input: { $toString: "$apt_number" }, regex: "^" + q } } };
  }
  return { name: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } };
}

// One page of tenants, with what the page links need
async function getUsersPage({ page = 1, q = "" } = {}) {
  const users = await tenants();
  q = String(q || "").trim().slice(0, 60);
  const filter = tenantFilter(q);
  const total = await users.countDocuments(filter);
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  page = Math.min(Math.max(1, parseInt(page, 10) || 1), pages);
  const list = await users
    .find(filter, { projection: { user_id: 1, name: 1, apt_number: 1, email: 1, phone: 1 } })
    .sort({ user_id: 1 })
    .skip((page - 1) * PER_PAGE)
    .limit(PER_PAGE)
    .toArray();
  return { users: list, total, page, pages, perPage: PER_PAGE, q };
}

async function getStats() {
  const users = await tenants();
  const open = { request: { $exists: true }, "maintenance.status": { $ne: "Completed" } };
  const [tenantCount, openRequests, highPriority] = await Promise.all([
    users.countDocuments({}),
    users.countDocuments(open),
    users.countDocuments({ ...open, "maintenance.priority": "high" }),
  ]);
  return { tenants: tenantCount, openRequests, highPriority };
}

async function getUserById(user_id) {
  const users = await tenants();
  return users
    .find({ user_id: parseInt(user_id) }, { projection: { user_id: 1, name: 1, apt_number: 1, email: 1, phone: 1 } })
    .limit(1)
    .toArray();
}

async function updateUser(user_id, newUser) {
  const users = await tenants();
  return users.updateOne(
    { user_id: parseInt(user_id) },
    {
      $set: {
        name: newUser.name,
        apt_number: parseInt(newUser.apt_number),
        email: newUser.email,
        phone: (newUser.phone || "").trim(),
      },
    }
  );
}

// Returns the deleted tenant (or null), so the delete can be undone with restoreUser()
async function deleteUser(user_id) {
  const users = await tenants();
  const user = await users.findOneAndDelete({ user_id: parseInt(user_id) });
  // Remove the tenant's request title from the Redis hash too
  if (user && user.request) await (await redis()).hDel(REDIS_KEY, requestKey(user.request.request_id));
  return user;
}

// Puts a deleted tenant back exactly as it was, with its request
async function restoreUser(user) {
  const users = await tenants();
  await users.insertOne(user);
  if (user.request) {
    await (await redis()).hSet(REDIS_KEY, { [requestKey(user.request.request_id)]: user.request.title });
  }
}

async function createUser(newUser) {
  const users = await tenants();
  const user_id = await nextId("user_id");
  return users.insertOne({
    user_id,
    name: newUser.name,
    apt_number: parseInt(newUser.apt_number),
    email: newUser.email,
    phone: (newUser.phone || "").trim(),
  });
}

// *********** REQUESTS *********** //
// A request lives inside its tenant's document, next to its maintenance and contractor details.
async function getRequests() {
  const users = await tenants();
  const res = await users
    .find({ request: { $exists: true } })
    .project({
      request_title: "$request.title",
      request_id: "$request.request_id",
      priority: "$maintenance.priority",
      status: "$maintenance.status",
      contractor: "$contractor.name",
      user_id: 1,
      name: 1,
      apt_number: 1,
    })
    .sort({ "request.request_id": 1 })
    .limit(500)
    .toArray();

  // Refresh the Redis hash with the request titles
  const cache = await redis();
  await cache.del(REDIS_KEY);
  if (res.length) {
    await cache.hSet(
      REDIS_KEY,
      Object.fromEntries(res.map((r) => [requestKey(r.request_id), r.request_title]))
    );
  }
  return res;
}

// Sort choices for the requests list
const REQUEST_SORTS = {
  number: { request_id: 1 },
  newest: { request_id: -1 },
  priority: { priorityRank: 1, request_id: 1 },
  status: { statusRank: 1, request_id: 1 },
};

// One page of requests, filtered by status and priority and sorted
async function getRequestsPage({ page = 1, status = "", priority = "", sort = "number" } = {}) {
  const users = await tenants();
  const match = { request: { $exists: true } };
  if (status) match["maintenance.status"] = status;
  if (priority) match["maintenance.priority"] = priority;
  const total = await users.countDocuments(match);
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  page = Math.min(Math.max(1, parseInt(page, 10) || 1), pages);
  const requests = await users
    .aggregate([
      { $match: match },
      {
        $project: {
          _id: 0,
          request_title: "$request.title",
          request_id: "$request.request_id",
          priority: "$maintenance.priority",
          status: "$maintenance.status",
          contractor: "$contractor.name",
          opened_at: { $ifNull: ["$maintenance.opened_at", "$maintenance.timestamp"] },
          completed_at: "$maintenance.completed_at",
          user_id: 1,
          name: 1,
          apt_number: 1,
          // High priority first; open requests before finished ones
          priorityRank: { $indexOfArray: [["high", "medium", "low"], "$maintenance.priority"] },
          statusRank: { $indexOfArray: [["Pending", "In-Progress", "Completed"], "$maintenance.status"] },
        },
      },
      { $sort: REQUEST_SORTS[sort] || REQUEST_SORTS.number },
      { $skip: (page - 1) * PER_PAGE },
      { $limit: PER_PAGE },
    ])
    .toArray();
  return { requests, total, page, pages, perPage: PER_PAGE };
}

async function getCachedTitles() {
  return (await redis()).hGetAll(REDIS_KEY);
}

async function getRequestById(request_id) {
  const users = await tenants();
  return users
    .find({ "request.request_id": parseInt(request_id) })
    .project({
      request_title: "$request.title",
      request_id: "$request.request_id",
      priority: "$maintenance.priority",
      status: "$maintenance.status",
      opened_at: { $ifNull: ["$maintenance.opened_at", "$maintenance.timestamp"] },
      completed_at: "$maintenance.completed_at",
      history: { $ifNull: ["$maintenance.history", []] },
      user_id: 1,
      name: 1,
    })
    .limit(1)
    .toArray();
}

async function updateRequest(request_id, newRequest) {
  const users = await tenants();
  const filter = { "request.request_id": parseInt(request_id) };
  const [before] = await users.find(filter).limit(1).toArray();
  if (!before) throw new Error("Request " + request_id + " not found");

  // Write down what changed, so the request keeps its history
  const at = new Date();
  const changes = [];
  const was = before.maintenance || {};
  if (newRequest.status && newRequest.status !== was.status) changes.push({ at, event: "status", from: was.status, to: newRequest.status });
  if (newRequest.priority && newRequest.priority !== was.priority) changes.push({ at, event: "priority", from: was.priority, to: newRequest.priority });
  if (newRequest.title && newRequest.title !== before.request.title) changes.push({ at, event: "title", from: before.request.title, to: newRequest.title });

  const set = {
    "request.title": newRequest.title,
    "maintenance.priority": newRequest.priority,
    "maintenance.status": newRequest.status,
  };
  if (newRequest.status !== was.status) set["maintenance.completed_at"] = newRequest.status === "Completed" ? at : null;
  const update = { $set: set };
  if (changes.length) update.$push = { "maintenance.history": { $each: changes } };
  const res = await users.updateOne(filter, update);
  await (await redis()).hSet(REDIS_KEY, { [requestKey(request_id)]: newRequest.title });
  return res;
}

async function deleteRequest(request_id) {
  const users = await tenants();
  const res = await users.updateOne(
    { "request.request_id": parseInt(request_id) },
    { $unset: { request: "", maintenance: "", contractor: "" } }
  );
  await (await redis()).hDel(REDIS_KEY, requestKey(request_id));
  return res;
}

async function createRequest(newRequest) {
  const users = await tenants();
  const user_id = parseInt(newRequest.user_id);
  const [user] = await users.find({ user_id }).limit(1).toArray();
  if (!user) throw new Error("Tenant " + newRequest.user_id + " does not exist");
  if (user.request) throw new Error("Tenant " + user_id + " already has an open request");

  const request_id = await nextId("request.request_id");
  const res = await users.updateOne(
    { user_id },
    {
      $set: {
        request: { request_id, title: newRequest.title },
        maintenance: {
          priority: newRequest.priority || "low",
          status: "Pending",
          timestamp: new Date().toLocaleDateString("en-US"),
          opened_at: new Date(),
          completed_at: null,
          history: [{ at: new Date(), event: "opened", to: newRequest.priority || "low" }],
        },
      },
    }
  );
  await (await redis()).hSet(REDIS_KEY, { [requestKey(request_id)]: newRequest.title });
  return { ...res, request_id };
}

async function status() {
  const users = await tenants();
  await users.estimatedDocumentCount();
  return { mongo: "connected", redis: (await redis()).kind };
}

module.exports = {
  seedIfEmpty,
  resetIfDue,
  getUsers,
  getUsersPage,
  getStats,
  getUserById,
  updateUser,
  deleteUser,
  restoreUser,
  createUser,
  getRequests,
  getRequestsPage,
  getCachedTitles,
  getRequestById,
  updateRequest,
  deleteRequest,
  createRequest,
  status,
};
