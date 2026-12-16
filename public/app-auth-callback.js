(function () {
  var target = "app.canteencue.iter://auth/callback" + (window.location.search || "") + (window.location.hash || "");
  var btn = document.getElementById("open-app");
  if (btn) btn.setAttribute("href", target);
  window.location.replace(target);
})();
