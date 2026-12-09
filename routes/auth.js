// Manager sign-in. Visitors can look around; adding, editing and deleting need the manager account.
// MANAGER_EMAIL and MANAGER_PASSWORD set the account. Without MANAGER_PASSWORD a sample account is used,
// and the sign-in page tells portfolio visitors how to use it.
const crypto = require("crypto");
const express = require("express");

const EMAIL = (process.env.MANAGER_EMAIL || "building.manager@example.com").toLowerCase();
const PASSWORD = process.env.MANAGER_PASSWORD || "Repairs2026!";
const SAMPLE = process.env.MANAGER_PASSWORD ? null : { email: EMAIL, password: PASSWORD };
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const COOKIE = "manager";
const HOURS = 8;

// Compare without leaking how much of the text matched
const same = (a, b) =>
  crypto.timingSafeEqual(crypto.createHash("sha256").update(String(a)).digest(), crypto.createHash("sha256").update(String(b)).digest());

// Only go back to a page of this site after signing in
const safeNext = (next) => (typeof next === "string" && /^\/(?!\/)/.test(next) && !next.startsWith("/login") ? next : "/");

// Pages and actions that change data
const CHANGES = /^\/(users|requests)\/(create|\d+\/(edit|delete|restore))\/?$/;

function signedIn(req, res, next) {
  req.isManager = req.signedCookies[COOKIE] === EMAIL;
  res.locals.manager = req.isManager;
  res.locals.currentUrl = req.originalUrl;
  next();
}

function protect(req, res, next) {
  if (req.isManager || (req.method === "GET" && !CHANGES.test(req.path))) return next();
  // For a form sent while signed out, come back to the page it was sent from
  let back = req.originalUrl;
  if (req.method !== "GET") {
    try {
      const ref = new URL(req.get("Referer") || "", `${req.protocol}://${req.get("host")}`);
      back = ref.host === req.get("host") ? ref.pathname + ref.search : "/";
    } catch {
      back = "/";
    }
  }
  res.redirect("/login?next=" + encodeURIComponent(back));
}

const router = express.Router();

router.get("/login", (req, res) => {
  if (req.isManager) return res.redirect(safeNext(req.query.next));
  res.render("login", { next: safeNext(req.query.next), sample: SAMPLE, email: "", err: null, type: "danger" });
});

router.post("/login", async (req, res) => {
  const next = safeNext(req.body.next);
  const email = String(req.body.email || "").trim().toLowerCase();
  if (same(email, EMAIL) && same(req.body.password || "", PASSWORD)) {
    res.cookie(COOKIE, EMAIL, { signed: true, httpOnly: true, sameSite: "lax", secure: req.secure, maxAge: HOURS * 3600 * 1000 });
    return res.redirect(next);
  }
  await new Promise((r) => setTimeout(r, 400)); // slows down password guessing
  res.status(401).render("login", { next, sample: SAMPLE, email, err: "Incorrect email or password.", type: "danger" });
});

router.post("/logout", (req, res) => {
  res.clearCookie(COOKIE, { signed: true, httpOnly: true, sameSite: "lax", secure: req.secure });
  res.redirect(safeNext(req.body.next));
});

module.exports = { SECRET, signedIn, protect, router };
