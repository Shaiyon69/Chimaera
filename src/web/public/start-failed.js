// Says so when the page's own code cannot start, instead of a blank page. An old browser cannot
// read that code, so this file is plain old JavaScript, with its text in it. React replaces the
// text if the page starts after all.
(function () {
  function say() {
    var root = document.getElementById("root");
    if (!root || root.firstChild) return;
    var title = document.createElement("h1");
    title.textContent = "Chimaera could not start";
    var body = document.createElement("p");
    body.textContent =
      "Your browser may be too old. Update it, check your connection, then open this page again.";
    var box = document.createElement("main");
    box.setAttribute("role", "alert");
    box.style.cssText =
      "max-width:520px;margin:0 auto;padding:32px 16px;font:16px/1.5 sans-serif";
    box.appendChild(title);
    box.appendChild(body);
    root.appendChild(box);
  }

  // Capturing, because a script that did not load tells only itself.
  window.addEventListener("error", say, true);
  window.addEventListener("unhandledrejection", say);
  if (!("noModule" in document.createElement("script")))
    window.addEventListener("load", say);
})();
