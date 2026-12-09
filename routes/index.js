let express = require("express");
let router = express.Router();

const {
  getUsers,
  getStats,
  getUserById,
  updateUser,
  deleteUser,
  restoreUser,
  createUser,
  getRequests,
  getCachedTitles,
  getRequestById,
  updateRequest,
  deleteRequest,
  createRequest,
  status,
} = require("../db/db_MongoRedis.js");

const PRIORITIES = ["low", "medium", "high"];
const STATUSES = ["Pending", "In-Progress", "Completed"];

// A deleted tenant is kept for a few seconds so the delete can be undone
const UNDO_SECONDS = 5;
const recentlyDeleted = new Map(); // user_id -> { user, until }

/* GET home page */
router.get("/", async function (req, res) {
  let stats = null;
  try {
    stats = await getStats();
  } catch (exception) {
    console.log("Error reading stats", exception);
  }
  res.render("home", { stats });
});

/* GET tenants page */
router.get("/tenants", async function (req, res) {
  try {
    const users = await getUsers();
    let err = req.query.msg || "";
    let undo = null;
    if (req.query.deleted) {
      const entry = recentlyDeleted.get(req.query.deleted);
      const seconds = entry ? Math.ceil((entry.until - Date.now()) / 1000) : 0;
      if (seconds > 0) undo = { user_id: entry.user.user_id, name: entry.user.name, seconds };
      else err = "Tenant deleted";
    }
    res.render("tenants", { users, err, undo, type: req.query.type || "success" });
  } catch (exception) {
    console.log("Error reading tenants", exception);
    res.render("tenants", { users: [], err: `Database error: ${exception.message}`, undo: null, type: "danger" });
  }
});

/* Render Edit page. */
router.get("/users/:user_id/edit", async function (req, res) {
  try {
    const found = await getUserById(req.params.user_id);
    if (found.length === 1) {
      res.render("users_edit", { user: found[0], err: null, type: "success" });
    } else {
      res.redirect("/tenants?type=danger&msg=" + encodeURIComponent("Tenant " + req.params.user_id + " not found"));
    }
  } catch (exception) {
    console.log("Error reading tenant", exception);
    res.redirect("/tenants?type=danger&msg=" + encodeURIComponent(exception.message));
  }
});

// Actually edits a tenant
router.post("/users/:user_id/edit", async function (req, res) {
  try {
    await updateUser(req.params.user_id, req.body);
    const found = await getUserById(req.params.user_id);
    res.render("users_edit", { user: found[0], err: "Tenant updated", type: "success" });
  } catch (exception) {
    console.log("Error updating tenant", exception);
    res.redirect("/tenants?type=danger&msg=" + encodeURIComponent(exception.message));
  }
});

// Delete a tenant (after the user confirms). It can be undone for a few seconds.
router.post("/users/:user_id/delete", async function (req, res) {
  try {
    const user = await deleteUser(req.params.user_id);
    if (!user) return res.redirect("/tenants?type=danger&msg=" + encodeURIComponent("Tenant not found"));
    const key = String(user.user_id);
    recentlyDeleted.set(key, { user, until: Date.now() + UNDO_SECONDS * 1000 });
    // Kept a little longer than the Undo button shows, for slow connections
    setTimeout(() => recentlyDeleted.delete(key), (UNDO_SECONDS + 3) * 1000).unref();
    res.redirect("/tenants?deleted=" + key);
  } catch (exception) {
    console.log("Error deleting tenant", exception);
    res.redirect("/tenants?type=danger&msg=" + encodeURIComponent(exception.message));
  }
});

// Undo a delete
router.post("/users/:user_id/restore", async function (req, res) {
  const entry = recentlyDeleted.get(req.params.user_id);
  if (!entry) {
    return res.redirect("/tenants?type=danger&msg=" + encodeURIComponent("Too late to undo: the tenant was deleted for good."));
  }
  try {
    recentlyDeleted.delete(req.params.user_id);
    await restoreUser(entry.user);
    res.redirect("/tenants?type=success&msg=" + encodeURIComponent("Tenant " + entry.user.name + " restored"));
  } catch (exception) {
    console.log("Error restoring tenant", exception);
    const msg = exception.code === 11000 ? "Could not restore: tenant number " + entry.user.user_id + " is now used by another tenant." : exception.message;
    res.redirect("/tenants?type=danger&msg=" + encodeURIComponent(msg));
  }
});

// Render Create tenant page
router.get("/users/create", function (req, res) {
  res.render("users_create", { err: null, type: "success" });
});

// Actually creates a tenant
router.post("/users/create", async function (req, res) {
  try {
    await createUser(req.body);
    res.redirect("/tenants?type=success&msg=" + encodeURIComponent("Tenant created"));
  } catch (exception) {
    console.log("Error creating tenant", exception);
    res.render("users_create", { err: "Error creating tenant: " + exception.message, type: "danger" });
  }
});

// *********** REQUESTS *********** //

/* GET requests page. */
router.get("/requests", async function (req, res) {
  try {
    const requests = await getRequests();
    const cached = Object.keys(await getCachedTitles()).length;
    res.render("requests", { requests, cached, err: req.query.msg || null, type: req.query.type || "success" });
  } catch (exception) {
    console.log("Error reading requests", exception);
    res.render("requests", { requests: [], cached: 0, err: `Database error: ${exception.message}`, type: "danger" });
  }
});

/* Render request edit page. */
router.get("/requests/:request_id/edit", async function (req, res) {
  try {
    const found = await getRequestById(req.params.request_id);
    if (found.length === 1) {
      res.render("requests_edit", { request: found[0], PRIORITIES, STATUSES, err: null, type: "success" });
    } else {
      res.redirect("/requests?type=danger&msg=" + encodeURIComponent("Request " + req.params.request_id + " not found"));
    }
  } catch (exception) {
    console.log("Error reading request", exception);
    res.redirect("/requests?type=danger&msg=" + encodeURIComponent(exception.message));
  }
});

// Actually edits a request
router.post("/requests/:request_id/edit", async function (req, res) {
  try {
    await updateRequest(req.params.request_id, req.body);
    const found = await getRequestById(req.params.request_id);
    res.render("requests_edit", { request: found[0], PRIORITIES, STATUSES, err: "Request updated", type: "success" });
  } catch (exception) {
    console.log("Error updating request", exception);
    res.redirect("/requests?type=danger&msg=" + encodeURIComponent(exception.message));
  }
});

// Delete a request
router.get("/requests/:request_id/delete", async function (req, res) {
  try {
    const result = await deleteRequest(req.params.request_id);
    const ok = result.modifiedCount === 1;
    res.redirect(
      "/requests?type=" + (ok ? "success" : "danger") + "&msg=" + encodeURIComponent(ok ? "Request deleted" : "Request not found")
    );
  } catch (exception) {
    console.log("Error deleting request", exception);
    res.redirect("/requests?type=danger&msg=" + encodeURIComponent(exception.message));
  }
});

// Render Create request page
router.get("/requests/create", async function (req, res) {
  try {
    const users = await getUsers();
    res.render("requests_create", { users, PRIORITIES, err: null, type: "success" });
  } catch (exception) {
    res.redirect("/requests?type=danger&msg=" + encodeURIComponent(exception.message));
  }
});

// Actually creates a request
router.post("/requests/create", async function (req, res) {
  try {
    // Without JavaScript the tenant id is empty: find it from the picked suggestion "Name · unit N (#id)"
    if (!req.body.user_id && req.body.tenant) {
      const m = String(req.body.tenant).match(/\(#(\d+)\)\s*$/);
      if (m) req.body.user_id = m[1];
    }
    if (!req.body.user_id) throw new Error("Pick a tenant from the suggestions");
    const created = await createRequest(req.body);
    res.redirect("/requests?type=success&msg=" + encodeURIComponent("Request " + created.request_id + " created"));
  } catch (exception) {
    console.log("Error creating request", exception);
    const users = await getUsers().catch(() => []);
    res.render("requests_create", { users, PRIORITIES, err: exception.message, type: "danger" });
  }
});

// Health check used by the hosting service
router.get("/health", async function (req, res) {
  try {
    res.json({ ok: true, ...(await status()) });
  } catch (exception) {
    res.status(500).json({ ok: false, error: exception.message });
  }
});

module.exports = router;
