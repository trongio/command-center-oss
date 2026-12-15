// Applies the saved theme before the first paint so there is no flash. A file, not an inline script:
// the page's content security policy allows none.
try {
  var t = localStorage.getItem("cc.theme");
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
} catch (e) {}
