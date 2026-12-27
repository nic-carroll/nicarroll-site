/* Anonymous click and download counter for niccarroll.org.
   Tracks only what is clicked or downloaded (counts only). Zero cookies, zero visitor IDs, zero personal data. */
(function () {
  if (navigator.doNotTrack === "1") return;
  var IGNORE_KEY = "nc.owner.ignore.v1";
  var KEY = "nc.stats.local.v1";
  try {
    var qs = new URLSearchParams(location.search || "");
    if (qs.get("notrack") === "1") {
      localStorage.setItem(IGNORE_KEY, "1");
      localStorage.removeItem(KEY);
    } else if (qs.get("notrack") === "0") {
      localStorage.removeItem(IGNORE_KEY);
    }
    if (localStorage.getItem(IGNORE_KEY) === "1") return;
  } catch (e) {}

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return { clicks: {}, downloads: {}, pages: {}, updatedAt: null };
  }

  function save(st) {
    st.updatedAt = new Date().toISOString();
    try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {}
  }

  function slugify(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 72) || "item";
  }

  function ping(eventType, id, label, url) {
    var safeId = slugify(id);
    var safeLabel = String(label || id || "").replace(/\s+/g, " ").trim().slice(0, 110);
    var q = "/_t?e=" + encodeURIComponent(eventType) + "&k=" + encodeURIComponent(safeId);
    try {
      if (navigator.sendBeacon) navigator.sendBeacon(q);
      else fetch(q, { method: "GET", keepalive: true, credentials: "omit" }).catch(function () {});
    } catch (e) {}

    var st = load();
    var bucket = eventType === "download" ? st.downloads : eventType === "page" ? st.pages : st.clicks;
    if (!bucket[safeId]) bucket[safeId] = { label: safeLabel, url: url || "", count: 0, lastAt: "" };
    bucket[safeId].count += 1;
    if (safeLabel) bucket[safeId].label = safeLabel;
    if (url) bucket[safeId].url = url;
    bucket[safeId].lastAt = new Date().toISOString().slice(0, 10);
    save(st);
  }

  // Record anonymous page view count for public indexable pages
  var path = (location.pathname || "/").replace(/\/index\.html$/, "/") || "/";
  if (!document.querySelector('meta[name="robots"][content*="noindex"]')) {
    ping("page", path === "/" ? "home" : path.replace(/^\//, ""), document.title || path, path);
  }

  // Track clicks on downloads, brief stories, tool links, and showcase links
  document.addEventListener("click", function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
    if (!a) return;
    var href = a.getAttribute("href") || "";
    if (!href || href.charAt(0) === "#") return;
    var label = (a.dataset.trackLabel || a.textContent || href).replace(/\s+/g, " ").trim();
    var isDownload = a.hasAttribute("download") || /\.(pdf|zip|md|gs|json|csv|docx|pptx)(\?|$)/i.test(href);
    if (isDownload) {
      ping("download", a.dataset.trackId || href.split("/").pop(), label, href);
      return;
    }
    var isExternal = /^https?:\/\//i.test(href) && href.indexOf(location.origin) !== 0;
    var isTracked = Boolean(a.dataset.trackId) || isExternal || /\/(brief|reimagine|showcase|k12-playbook|k12-directions|brand|security)\.html/i.test(href);
    if (isTracked) {
      var id = a.dataset.trackId || (isExternal ? label.slice(0, 50) : href.replace(/^\//, ""));
      ping("click", id, label, href);
    }
  }, { passive: true });

  window.ncTrack = ping;
})();
