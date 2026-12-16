(function () {
  var SITE_KEY = "0x4AAAAAAGhnXixGsIOjHNeA";
  var turnstileToken = "";

  function mountTurnstile() {
    var container = document.getElementById("turnstile-container");
    if (!container) return;
    if (window.turnstile && typeof window.turnstile.render === "function") {
      window.turnstile.render(container, {
        sitekey: SITE_KEY,
        theme: "dark",
        callback: function (tok) { turnstileToken = tok || ""; },
        "expired-callback": function () { turnstileToken = ""; }
      });
    } else {
      setTimeout(mountTurnstile, 300);
    }
  }
  mountTurnstile();

  var form = document.getElementById("delete-form");
  var btn = document.getElementById("submit-btn");
  var msgBox = document.getElementById("status-msg");

  function showMsg(text, ok) {
    if (!msgBox) return;
    msgBox.textContent = text;
    msgBox.className = "msg " + (ok ? "ok" : "err");
  }

  if (form) {
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      var email = String(document.getElementById("email").value || "").trim().toLowerCase();
      var password = String(document.getElementById("password").value || "");
      var reason = String(document.getElementById("reason").value || "").trim();
      var confirmWord = String(document.getElementById("confirmWord").value || "").trim();

      if (confirmWord !== "DELETE") {
        showMsg("Please type DELETE in the confirmation box.", false);
        return;
      }
      if (!email.endsWith("@gmail.com") || password.length < 6) {
        showMsg("Please enter your valid registered @gmail.com address and password.", false);
        return;
      }
      if (!turnstileToken) {
        showMsg("Please complete the human verification check before submitting.", false);
        return;
      }

      btn.disabled = true;
      btn.textContent = "Scheduling Deletion...";
      try {
        var res = await fetch("/account", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "request-deletion",
            email: email,
            password: password,
            reason: reason,
            turnstileToken: turnstileToken
          })
        });
        var data = await res.json().catch(function () { return {}; });
        if (res.ok && data.ok) {
          showMsg(data.message || "Account deletion scheduled (7-day recovery window).", true);
          form.reset();
        } else {
          showMsg((data.error && data.error.message) || "Unable to verify credentials or schedule deletion.", false);
        }
      } catch {
        showMsg("Network error while contacting server. Please retry.", false);
      } finally {
        btn.disabled = false;
        btn.textContent = "Schedule Account Deletion";
        turnstileToken = "";
        if (window.turnstile && typeof window.turnstile.reset === "function") {
          window.turnstile.reset();
        }
      }
    });
  }
})();
