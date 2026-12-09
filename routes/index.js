let express = require("express");
let router = express.Router();

const {
  getUsers,
  getStats,
  getUserById,
  updateUser,
  deleteUser,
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
    res.render("tenants", { users, err: req.query.msg || "", type: req.query.type || "success" });
  } catch (exception) {
    console.log("Error reading tenants", exception);
    res.render("tenants", { users: [], err: `Database error: ${exception.message}`, type: "danger" });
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

// Delete a tenant
router.get("/users/:user_id/delete", async function (req, res) {
  try {
    const result = await deleteUser(req.params.user_id);
    const ok = result.deletedCount === 1;
    res.redirect(
      "/tenants?type=" + (ok ? "success" : "danger") + "&msg=" + encodeURIComponent(ok ? "Tenant deleted" : "Tenant not found")
    );
  } catch (exception) {
    console.log("Error deleting tenant", exception);
    res.redirect("/tenants?type=danger&msg=" + encodeURIComponent(exception.message));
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
