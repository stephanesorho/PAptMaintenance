let createError = require("http-errors");
let express = require("express");
let path = require("path");
let cookieParser = require("cookie-parser");
let logger = require("morgan");

let indexRouter = require("./routes/index");
let auth = require("./routes/auth");

let app = express();

// view engine setup
app.set("views", path.join(__dirname, "views"));
app.set("view engine", "ejs");
app.set("trust proxy", 1); // the host serves the app over HTTPS through a proxy

app.use(logger("dev"));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser(auth.SECRET));
app.use(express.static(path.join(__dirname, "public")));

// Put the sample data back once a week
const { resetIfDue } = require("./db/db_MongoRedis.js");
app.use((req, res, next) => resetIfDue().then(() => next(), next));

app.use(auth.signedIn);
app.use("/", auth.router);
app.use(auth.protect);
app.use("/", indexRouter);

// catch 404 and forward to error handler
app.use(function (req, res, next) {
  next(createError(404));
});

// error handler
app.use(function (err, req, res, next) {
  // set locals, only providing error in development
  res.locals.message = err.message;
  res.locals.error = req.app.get("env") === "development" ? err : {};

  // render the error page
  res.status(err.status || 500);
  res.render("error");
});

module.exports = app;
