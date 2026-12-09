// Show dates in the visitor's own time zone: "Dec 2, 2026", or "Dec 2, 2026, 3:40 PM" when data-time is set
document.querySelectorAll("time[datetime]").forEach(function (el) {
  var d = new Date(el.getAttribute("datetime"));
  if (isNaN(d)) return;
  var opts = { month: "short", day: "numeric", year: "numeric" };
  if (el.hasAttribute("data-time")) { opts.hour = "numeric"; opts.minute = "2-digit"; }
  el.textContent = d.toLocaleString("en-US", opts);
});
