/* Shared InSTALLments by NicCarroll.org poster renderer and offline SVG QR code generator
   for niccarroll.org/brief.html and niccarroll.org/installments.html. */
(function (global) {
  "use strict";

  var QRGen = (function () {
    var EXP = new Uint8Array(512);
    var LOG = new Uint8Array(256);
    var x = 1;
    for (var i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 256) x ^= 285;
    }
    for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255];

    function gfMul(a, b) {
      return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];
    }

    function rsPoly(ecCount) {
      var p = [1];
      for (var k = 0; k < ecCount; k++) {
        var next = new Array(p.length + 1).fill(0);
        for (var m = 0; m < p.length; m++) {
          next[m] ^= p[m];
          next[m + 1] ^= gfMul(p[m], EXP[k]);
        }
        p = next;
      }
      return p;
    }

    function rsEncode(data, ecCount) {
      var gen = rsPoly(ecCount);
      var res = new Uint8Array(data.length + ecCount);
      res.set(data);
      for (var k = 0; k < data.length; k++) {
        var coef = res[k];
        if (coef !== 0) {
          for (var m = 0; m < gen.length; m++) {
            res[k + m] ^= gfMul(gen[m], coef);
          }
        }
      }
      return res.slice(data.length);
    }

    var SPECS = {
      1:  [26,  7,  1, []],
      2:  [44,  10, 1, [6, 18]],
      3:  [70,  15, 1, [6, 22]],
      4:  [100, 20, 1, [6, 26]],
      5:  [134, 26, 1, [6, 30]],
      6:  [172, 18, 2, [6, 34]],
      7:  [196, 20, 2, [6, 22, 38]],
      8:  [242, 24, 2, [6, 24, 42]],
      9:  [292, 30, 2, [6, 26, 46]],
      10: [346, 18, 4, [6, 28, 50]]
    };

    function pickVersion(byteLen) {
      for (var v = 1; v <= 10; v++) {
        var s = SPECS[v];
        var dataCap = s[0] - s[1] * s[2];
        var headerBytes = v < 10 ? 2 : 3;
        if (byteLen + headerBytes <= dataCap) return v;
      }
      return 10;
    }

    function buildMatrix(text) {
      var bytes = new TextEncoder().encode(text || "https://niccarroll.org/installments.html");
      var v = pickVersion(bytes.length);
      var spec = SPECS[v];
      var totalCW = spec[0], ecPer = spec[1], numBlocks = spec[2], align = spec[3];
      var dataCW = totalCW - ecPer * numBlocks;
      var size = v * 4 + 17;

      var bits = [];
      function pushBits(val, len) {
        for (var b = len - 1; b >= 0; b--) bits.push((val >> b) & 1);
      }
      pushBits(4, 4);
      var maxBytes = Math.min(bytes.length, dataCW - (v < 10 ? 2 : 3));
      pushBits(maxBytes, v < 10 ? 8 : 16);
      for (var i = 0; i < maxBytes; i++) pushBits(bytes[i], 8);
      pushBits(0, Math.min(4, dataCW * 8 - bits.length));
      while (bits.length % 8 !== 0) bits.push(0);

      var data = [];
      for (var bi = 0; bi < bits.length; bi += 8) {
        var byteVal = 0;
        for (var bj = 0; bj < 8; bj++) byteVal = (byteVal << 1) | bits[bi + bj];
        data.push(byteVal);
      }
      var padBytes = [0xEC, 0x11];
      var pIdx = 0;
      while (data.length < dataCW) data.push(padBytes[pIdx++ % 2]);

      var baseLen = Math.floor(dataCW / numBlocks);
      var extra = dataCW % numBlocks;
      var dBlocks = [], eBlocks = [], offset = 0;
      for (var blk = 0; blk < numBlocks; blk++) {
        var len = baseLen + (blk >= numBlocks - extra ? 1 : 0);
        var slice = new Uint8Array(data.slice(offset, offset + len));
        offset += len;
        dBlocks.push(slice);
        eBlocks.push(rsEncode(slice, ecPer));
      }

      var interleaved = [];
      var maxBLen = baseLen + (extra > 0 ? 1 : 0);
      for (var ii = 0; ii < maxBLen; ii++) {
        for (var b2 = 0; b2 < numBlocks; b2++) {
          if (ii < dBlocks[b2].length) interleaved.push(dBlocks[b2][ii]);
        }
      }
      for (var ei = 0; ei < ecPer; ei++) {
        for (var b3 = 0; b3 < numBlocks; b3++) interleaved.push(eBlocks[b3][ei]);
      }

      var m = [];
      var isFunc = [];
      for (var r0 = 0; r0 < size; r0++) {
        m.push(new Int8Array(size).fill(-1));
        isFunc.push(new Uint8Array(size));
      }

      function setMod(r, c, val, fn) {
        if (r >= 0 && r < size && c >= 0 && c < size) {
          m[r][c] = val ? 1 : 0;
          if (fn) isFunc[r][c] = 1;
        }
      }

      function drawFinder(fr, fc) {
        for (var dr = -1; dr <= 7; dr++) {
          for (var dc = -1; dc <= 7; dc++) {
            var inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
            var dark = inBox && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
            setMod(fr + dr, fc + dc, dark, true);
          }
        }
      }

      drawFinder(0, 0);
      drawFinder(0, size - 7);
      drawFinder(size - 7, 0);

      for (var t = 8; t < size - 8; t++) {
        setMod(6, t, t % 2 === 0, true);
        setMod(t, 6, t % 2 === 0, true);
      }

      for (var ai = 0; ai < align.length; ai++) {
        for (var aj = 0; aj < align.length; aj++) {
          var ar = align[ai], ac = align[aj];
          if (isFunc[ar][ac]) continue;
          for (var dr2 = -2; dr2 <= 2; dr2++) {
            for (var dc2 = -2; dc2 <= 2; dc2++) {
              setMod(ar + dr2, ac + dc2, Math.max(Math.abs(dr2), Math.abs(dc2)) !== 1, true);
            }
          }
        }
      }

      for (var f = 0; f < 9; f++) {
        if (!isFunc[8][f]) isFunc[8][f] = 1;
        if (!isFunc[f][8]) isFunc[f][8] = 1;
      }
      for (var f2 = size - 8; f2 < size; f2++) {
        isFunc[8][f2] = 1;
        isFunc[f2][8] = 1;
      }
      setMod(size - 8, 8, 1, true);

      if (v >= 7) {
        var rem = v;
        for (var vi = 0; vi < 12; vi++) rem = (rem << 1) ^ ((rem >> 11) * 0x1F25);
        var vBits = (v << 12) | rem;
        for (var vj = 0; vj < 18; vj++) {
          var bitV = (vBits >> vj) & 1;
          var va = Math.floor(vj / 3);
          var vb = size - 11 + (vj % 3);
          setMod(va, vb, bitV, true);
          setMod(vb, va, bitV, true);
        }
      }

      var allBits = [];
      for (var ci = 0; ci < interleaved.length; ci++) {
        for (var cb = 7; cb >= 0; cb--) allBits.push((interleaved[ci] >> cb) & 1);
      }
      var bitPos = 0;
      var up = true;
      for (var col = size - 1; col >= 1; col -= 2) {
        if (col === 6) col--;
        for (var step = 0; step < size; step++) {
          var row = up ? size - 1 - step : step;
          for (var dx = 0; dx < 2; dx++) {
            var cc = col - dx;
            if (!isFunc[row][cc]) {
              var bit = bitPos < allBits.length ? allBits[bitPos++] : 0;
              m[row][cc] = bit ^ (((row + cc) % 2 === 0) ? 1 : 0);
            }
          }
        }
        up = !up;
      }

      var fmt = 0x77C4;
      function fBit(idx) { return (fmt >> idx) & 1; }
      for (var k1 = 0; k1 <= 5; k1++) m[8][k1] = fBit(14 - k1);
      m[8][7] = fBit(8);
      m[8][8] = fBit(7);
      m[7][8] = fBit(6);
      for (var k2 = 0; k2 <= 5; k2++) m[5 - k2][8] = fBit(5 - k2);
      for (var k3 = 0; k3 < 8; k3++) m[8][size - 1 - k3] = fBit(k3);
      for (var k4 = 0; k4 < 7; k4++) m[size - 7 + k4][8] = fBit(14 - k4);

      return m;
    }

    function toSVG(text) {
      var m = buildMatrix(text);
      var n = m.length;
      var pad = 2;
      var dim = n + pad * 2;
      var d = "";
      for (var r = 0; r < n; r++) {
        for (var c = 0; c < n; c++) {
          if (m[r][c] === 1) d += "M" + (c + pad) + "," + (r + pad) + "h1v1h-1z";
        }
      }
      return '<svg viewBox="0 0 ' + dim + " " + dim + '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Scannable QR code"><rect width="' + dim + '" height="' + dim + '" fill="#FFFFFF"/><path d="' + d + '" fill="#0c1a2e"/></svg>';
    }

    return { toSVG: toSVG };
  })();

  var POSTER_THEMES = {
    "navy-amber": {
      name: "Navy and Amber",
      primary: "#0c1a2e",
      primaryMid: "#173052",
      secondary: "#1f5f9e",
      accent: "#b45309",
      gold: "#f2b43c",
      softBg: "#eef4fb"
    },
    "district-green": {
      name: "District Green and Gold",
      primary: "#14532d",
      primaryMid: "#166534",
      secondary: "#1d4ed8",
      accent: "#b91c1c",
      gold: "#f59e0b",
      softBg: "#ecfdf5"
    },
    "campus-blue": {
      name: "Campus Royal Blue",
      primary: "#0b3b8c",
      primaryMid: "#1251b5",
      secondary: "#0369a1",
      accent: "#b3261e",
      gold: "#38bdf8",
      softBg: "#eff6ff"
    },
    "cyber-slate": {
      name: "Cybersecurity Slate",
      primary: "#111827",
      primaryMid: "#1f2937",
      secondary: "#0369a1",
      accent: "#b91c1c",
      gold: "#f59e0b",
      softBg: "#f1f5f9"
    }
  };

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function nicLogoSVG(gold, size) {
    var s = size || 54;
    return '<svg viewBox="0 0 120 120" width="' + s + '" height="' + s + '" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<g transform="translate(8 12) scale(.86)" fill="none" stroke-linecap="round">' +
      '<path transform="translate(2 2)" stroke="' + gold + '" stroke-width="6" d="M104 22 C70 6 22 40 14 88 C11 108 30 112 48 104 C66 96 80 84 90 70"/>' +
      '<path transform="translate(6 8) scale(.9)" stroke="#FFFFFF" stroke-width="8" stroke-linejoin="miter" stroke-miterlimit="12" d="M20 88 C40 76 56 52 64 24 L58 94 C64 62 80 32 100 10"/>' +
      "</g></svg>";
  }

  function kickerIconSVG(tile) {
    var k = ((tile.kicker || "") + " " + (tile.type || "")).toLowerCase();
    if (k.indexOf("edtech") >= 0 || k.indexOf("best") >= 0) {
      return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
    }
    if (k.indexOf("tool") >= 0 || k.indexOf("how") >= 0) {
      return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>';
    }
    if (k.indexOf("security") >= 0 || k.indexOf("privacy") >= 0 || k.indexOf("callout") >= 0) {
      return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>';
    }
    if (k.indexOf("shortcut") >= 0 || k.indexOf("tip") >= 0) {
      return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM18 18h3v3h-3z"/></svg>';
  }

  function vocabIconSVG(kind, color) {
    if (kind === "waffle") {
      var rects = "";
      for (var r = 0; r < 3; r++) {
        for (var c = 0; c < 3; c++) {
          rects += '<rect x="' + (4 + c * 11) + '" y="' + (4 + r * 11) + '" width="8" height="8" rx="1.8" fill="' + color + '"/>';
        }
      }
      return '<svg viewBox="0 0 38 38" width="32" height="32">' + rects + "</svg>";
    }
    if (kind === "snowman") {
      return '<svg viewBox="0 0 38 38" width="32" height="32"><circle cx="19" cy="8" r="4" fill="' + color + '"/><circle cx="19" cy="19" r="4" fill="' + color + '"/><circle cx="19" cy="30" r="4" fill="' + color + '"/></svg>';
    }
    if (kind === "hamburger") {
      return '<svg viewBox="0 0 38 38" width="32" height="32"><rect x="4" y="7" width="30" height="5" rx="2.5" fill="' + color + '"/><rect x="4" y="16.5" width="30" height="5" rx="2.5" fill="' + color + '"/><rect x="4" y="26" width="30" height="5" rx="2.5" fill="' + color + '"/></svg>';
    }
    return '<svg viewBox="0 0 38 38" width="32" height="32"><circle cx="8" cy="19" r="4" fill="none" stroke="' + color + '" stroke-width="2.6"/><circle cx="19" cy="19" r="4" fill="none" stroke="' + color + '" stroke-width="2.6"/><circle cx="30" cy="19" r="4" fill="none" stroke="' + color + '" stroke-width="2.6"/></svg>';
  }

  function renderPosterHTML(edition, options) {
    options = options || {};
    var interactive = Boolean(options.interactive);
    var selectedId = options.selectedTileId || "";
    var theme = POSTER_THEMES[edition.theme] || POSTER_THEMES["navy-amber"];

    var logoMarkup = edition.logoDataUrl
      ? '<img src="' + esc(edition.logoDataUrl) + '" alt="' + esc(edition.orgName) + ' logo">'
      : nicLogoSVG(theme.gold, 56);

    var tilesMarkup = (edition.tiles || []).map(function (tile) {
      var classes = ["inst-tile"];
      if (tile.fullWidth) classes.push("inst-full");
      if (tile.bgStyle === "solid-blue") classes.push("inst-solid-blue");
      if (tile.bgStyle === "solid-primary") classes.push("inst-solid-primary");
      if (tile.bgStyle === "soft-blue") classes.push("inst-soft-blue");
      if (tile.bgStyle === "soft-alert") classes.push("inst-soft-alert");
      if (interactive) classes.push("inst-interactive");
      if (interactive && tile.id === selectedId) classes.push("inst-selected");

      var isDarkBg = tile.bgStyle === "solid-blue" || tile.bgStyle === "solid-primary";
      var hClass = isDarkBg ? "inst-hc-white" : ("inst-hc-" + (tile.headingColor || "primary"));

      var inner = "";
      if (tile.kicker) {
        inner += '<div class="inst-kicker-wrap"><span class="inst-kicker">' + kickerIconSVG(tile) + "<span>" + esc(tile.kicker) + "</span></span></div>";
      }
      inner += '<h3 class="inst-tile-h ' + hClass + '">' + esc(tile.title) + "</h3>";
      if (tile.subtitle) {
        inner += '<p class="inst-tile-sub">' + esc(tile.subtitle) + "</p>";
      }

      if (tile.type === "shortcut") {
        var keys = Array.isArray(tile.keys) ? tile.keys : ["Win", "L"];
        var caps = keys.map(function (k, idx) {
          return (idx > 0 ? '<span class="inst-plus">+</span>' : "") + '<span class="inst-keycap">' + esc(k) + "</span>";
        }).join("");
        inner += '<div class="inst-keys">' + caps + "</div>";
        if (tile.text) inner += '<p class="inst-text inst-center">' + esc(tile.text) + "</p>";
        if (tile.footerNote) inner += '<div class="inst-foot-note">' + esc(tile.footerNote) + "</div>";
      } else if (tile.type === "vocab") {
        var items = Array.isArray(tile.vocabItems) ? tile.vocabItems : [];
        inner += '<div class="inst-vocab">' + items.map(function (v) {
          return '<div class="inst-vocab-item"><div class="inst-vocab-ic">' + vocabIconSVG(v.icon, v.color || theme.primary) + '</div><div class="inst-vocab-lbl" style="color:' + esc(v.color || theme.primary) + '">' + esc(v.label) + "</div></div>";
        }).join("") + "</div>";
      } else if (tile.type === "schedule") {
        var sItems = Array.isArray(tile.scheduleItems) ? tile.scheduleItems : [];
        inner += '<div class="inst-sched">' + sItems.map(function (line) {
          var parts = line.split(":");
          if (parts.length >= 2) {
            return "<div><strong>" + esc(parts[0]) + ":</strong> " + esc(parts.slice(1).join(":")) + "</div>";
          }
          return "<div>" + esc(line) + "</div>";
        }).join("") + "</div>";
      } else if (tile.type === "team") {
        var members = Array.isArray(tile.members) ? tile.members : [];
        inner += '<div class="inst-team">' + members.map(function (m) {
          var init = (m.name || "IT").split(/\s+/).map(function (w) { return w[0] || ""; }).join("").slice(0, 2).toUpperCase();
          return '<div class="inst-member"><div class="inst-avatar" style="background:' + esc(m.color || theme.primary) + '">' + esc(init) + '</div><div class="inst-m-name">' + esc(m.name) + '</div><div class="inst-m-role">' + esc(m.role) + "</div></div>";
        }).join("") + "</div>";
      } else {
        var hasQR = Boolean(tile.qrUrl && tile.qrUrl.trim());
        var bulletsHTML = (Array.isArray(tile.bullets) && tile.bullets.length)
          ? '<ul class="inst-bullets">' + tile.bullets.map(function (b) { return "<li>" + esc(b) + "</li>"; }).join("") + "</ul>"
          : "";
        var textHTML = tile.text ? '<p class="inst-text">' + esc(tile.text) + "</p>" : "";
        var qrHTML = hasQR
          ? '<div class="inst-qr">' +
              '<div class="inst-qr-frame">' + QRGen.toSVG(tile.qrUrl.trim()) + "</div>" +
              '<a class="inst-qr-lbl" href="' + esc(tile.qrUrl.trim()) + '" target="_blank" rel="noopener">' + esc(tile.qrLabel || "Open Link") + "</a>" +
            "</div>"
          : "";
        inner += '<div class="inst-row"><div class="inst-col">' + textHTML + bulletsHTML + "</div>" + qrHTML + "</div>";
        if (tile.footerNote) {
          inner += '<div class="inst-foot-note">' + esc(tile.footerNote) + "</div>";
        }
      }

      return '<article class="' + classes.join(" ") + '"' + (interactive ? ' data-tile-id="' + esc(tile.id) + '"' : "") + ">" + inner + "</article>";
    }).join("");

    return '<div class="inst-poster" style="--ip-primary:' + theme.primary + ";--ip-primary-mid:" + theme.primaryMid + ";--ip-secondary:" + theme.secondary + ";--ip-accent:" + theme.accent + ";--ip-gold:" + theme.gold + ";--ip-soft:" + theme.softBg + ';">' +
      '<div class="inst-head">' +
        '<div class="inst-head-top">' +
          '<div class="inst-org-wrap">' +
            '<div class="inst-logo">' + logoMarkup + "</div>" +
            '<div><div class="inst-org-name">' + esc(edition.orgName || "Weekly Tech Brief") + '</div><div class="inst-org-sub">' + esc(edition.orgSub || "K12 and Higher Ed Technology") + "</div></div>" +
          "</div>" +
          '<div class="inst-vol-pill">' +
            '<div class="inst-vol">' + esc(edition.vol || "Weekly Edition") + "</div>" +
            (edition.editionTag ? '<div class="inst-ed-tag">' + esc(edition.editionTag) + "</div>" : "") +
          "</div>" +
        "</div>" +
        '<div class="inst-title-row">' +
          '<div class="inst-main-title">In<span class="inst-stall">STALL</span>ments <span class="inst-by-brand">by NicCarroll.org</span></div>' +
          '<div class="inst-leader">' +
            '<span class="inst-leader-name">' + esc(edition.leaderName || "Nic Carroll") + "</span>" +
            '<span class="inst-leader-role">' + esc(edition.leaderRole || "Ed.S., CISSP, CETL") + "</span>" +
          "</div>" +
        "</div>" +
      "</div>" +
      '<div class="inst-gold-rule"></div>' +
      '<div class="inst-grid">' + tilesMarkup + "</div>" +
      '<div class="inst-poster-foot">' +
        '<div class="inst-foot-brand">' + nicLogoSVG(theme.gold, 22) + '<span>InSTALLments by NicCarroll.org</span></div>' +
        '<span>Print, Post, or Customize Free at niccarroll.org/installments.html</span>' +
      "</div>" +
    "</div>";
  }

  var POSTER_CSS = [
    ".inst-poster{--ip-primary:#0c1a2e;--ip-primary-mid:#173052;--ip-secondary:#1f5f9e;--ip-accent:#b45309;--ip-gold:#f2b43c;--ip-soft:#eef4fb;width:816px;min-height:1056px;background:#f3f6fa;color:#0f1c2e;border:1px solid #cbd5e1;border-radius:10px;display:flex;flex-direction:column;font-family:'Public Sans',system-ui,-apple-system,sans-serif;overflow:hidden;box-shadow:0 18px 42px rgba(12,26,46,.18);-webkit-text-size-adjust:100%;text-size-adjust:100%;}",
    ".inst-head{background:radial-gradient(circle at 88% 18%,rgba(242,180,60,.16) 0%,transparent 42%),linear-gradient(135deg,var(--ip-primary) 0%,var(--ip-primary-mid) 65%,var(--ip-primary) 100%);color:#ffffff;padding:18px 22px 15px;position:relative;}",
    ".inst-head-top{display:flex;align-items:center;justify-content:space-between;gap:14px;}",
    ".inst-org-wrap{display:flex;align-items:center;gap:13px;}",
    ".inst-logo{width:56px;height:56px;border-radius:14px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);display:flex;align-items:center;justify-content:center;flex-shrink:0;padding:4px;}",
    ".inst-logo img{max-width:100%;max-height:100%;object-fit:contain;border-radius:8px;}",
    ".inst-org-name{font-family:'Bricolage','Public Sans',sans-serif;font-size:21px;font-weight:800;letter-spacing:.03em;color:#ffffff;line-height:1.1;text-transform:uppercase;}",
    ".inst-org-sub{font-size:11.5px;font-weight:600;letter-spacing:.14em;color:#cbd8ea;text-transform:uppercase;margin-top:3px;}",
    ".inst-vol-pill{text-align:right;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.2);border-radius:12px;padding:7px 14px;flex-shrink:0;}",
    ".inst-vol{font-size:14.5px;font-weight:800;color:#ffffff;line-height:1.15;}",
    ".inst-ed-tag{font-size:11.5px;font-weight:700;color:var(--ip-gold);margin-top:2px;}",
    ".inst-title-row{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-top:12px;padding-top:10px;border-top:1px solid rgba(255,255,255,.14);}",
    ".inst-main-title{font-family:'Bricolage','Public Sans',sans-serif;font-size:34px;font-weight:800;letter-spacing:-.025em;color:#ffffff;line-height:1.05;}",
    ".inst-stall{color:var(--ip-gold);}",
    ".inst-by-brand{font-size:18px;font-weight:700;color:#dbe7f5;letter-spacing:-.01em;margin-left:4px;}",
    ".inst-leader{text-align:right;display:flex;flex-direction:column;line-height:1.2;flex-shrink:0;}",
    ".inst-leader-name{font-size:13px;font-weight:700;color:#ffffff;}",
    ".inst-leader-role{font-size:11px;font-weight:500;color:#cbd8ea;}",
    ".inst-gold-rule{height:5px;background:linear-gradient(90deg,var(--ip-gold) 0%,var(--ip-secondary) 55%,var(--ip-gold) 100%);}",
    ".inst-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:14px;flex:1;align-content:stretch;}",
    ".inst-tile{padding:14px 16px;border:1px solid #d5dfe9;border-top:4px solid var(--ip-secondary);border-radius:14px;display:flex;flex-direction:column;gap:7px;background:#ffffff;box-shadow:0 2px 6px rgba(12,26,46,.05);position:relative;}",
    ".inst-tile.inst-full{grid-column:1 / -1;}",
    ".inst-tile.inst-interactive:hover{outline:3px solid var(--ip-secondary);outline-offset:-2px;cursor:pointer;}",
    ".inst-tile.inst-selected{outline:3px solid var(--ip-secondary);outline-offset:-2px;background:#f5f9ff;}",
    ".inst-tile.inst-solid-blue{background:linear-gradient(145deg,var(--ip-secondary) 0%,var(--ip-primary-mid) 100%);color:#ffffff;border-color:transparent;border-top-color:var(--ip-gold);}",
    ".inst-tile.inst-solid-primary{background:linear-gradient(145deg,var(--ip-primary) 0%,var(--ip-primary-mid) 100%);color:#ffffff;border-color:transparent;border-top-color:var(--ip-gold);}",
    ".inst-tile.inst-soft-blue{background:linear-gradient(135deg,#ffffff 0%,var(--ip-soft) 100%);border-top-color:var(--ip-secondary);}",
    ".inst-tile.inst-soft-alert{background:linear-gradient(135deg,#ffffff 0%,#fef2f2 100%);border-top-color:#b91c1c;}",
    ".inst-kicker-wrap{display:flex;align-items:center;justify-content:flex-start;}",
    ".inst-kicker{display:inline-flex;align-items:center;gap:6px;font-size:10.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--ip-primary);background:var(--ip-soft);padding:4px 10px;border-radius:999px;border:1px solid rgba(15,28,46,.08);}",
    ".inst-solid-blue .inst-kicker,.inst-solid-primary .inst-kicker{color:var(--ip-gold);background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.18);}",
    ".inst-tile-h{font-family:'Bricolage','Public Sans',sans-serif;font-size:18.5px;font-weight:800;line-height:1.18;margin:0;letter-spacing:-.015em;}",
    ".inst-hc-primary{color:var(--ip-primary);}",
    ".inst-hc-secondary{color:var(--ip-secondary);}",
    ".inst-hc-accent{color:var(--ip-accent);}",
    ".inst-hc-dark{color:#0f1c2e;}",
    ".inst-hc-white{color:#ffffff;}",
    ".inst-tile-sub{font-size:12.8px;font-weight:700;margin:0;color:#475569;}",
    ".inst-solid-blue .inst-tile-sub,.inst-solid-primary .inst-tile-sub{color:#dbe7f5;}",
    ".inst-row{display:flex;align-items:center;gap:14px;flex:1;}",
    ".inst-col{flex:1;min-width:0;}",
    ".inst-text{font-size:12.8px;margin:0 0 6px;line-height:1.42;color:#1e293b;}",
    ".inst-solid-blue .inst-text,.inst-solid-primary .inst-text{color:#eaf2fb;}",
    ".inst-center{text-align:center;font-weight:600;}",
    ".inst-bullets{margin:0;padding-left:17px;font-size:12.5px;line-height:1.42;color:#1e293b;}",
    ".inst-bullets li{margin-bottom:4px;}",
    ".inst-bullets li::marker{color:var(--ip-secondary);}",
    ".inst-solid-blue .inst-bullets,.inst-solid-primary .inst-bullets{color:#f1f5f9;}",
    ".inst-solid-blue .inst-bullets li::marker,.inst-solid-primary .inst-bullets li::marker{color:var(--ip-gold);}",
    ".inst-foot-note{font-size:11.8px;font-weight:700;padding:6px 10px;border-radius:8px;background:rgba(15,28,46,.04);color:var(--ip-primary);margin-top:auto;}",
    ".inst-solid-blue .inst-foot-note,.inst-solid-primary .inst-foot-note{background:rgba(255,255,255,.1);color:var(--ip-gold);}",
    ".inst-keys{display:flex;align-items:center;justify-content:center;gap:8px;margin:8px 0;flex-wrap:wrap;}",
    ".inst-keycap{display:inline-flex;align-items:center;justify-content:center;min-width:46px;height:40px;padding:0 13px;border-radius:9px;background:linear-gradient(180deg,#ffffff 0%,#e2e8f0 100%);border:1.5px solid #94a3b8;box-shadow:0 3px 0 #64748b,inset 0 1px 0 #ffffff;font-size:15px;font-weight:800;color:#0f1c2e;}",
    ".inst-plus{font-size:18px;font-weight:900;color:var(--ip-secondary);}",
    ".inst-qr{display:flex;flex-direction:column;align-items:center;gap:5px;flex-shrink:0;background:#ffffff;padding:8px;border-radius:12px;border:1.5px solid #cbd5e1;box-shadow:0 3px 10px rgba(12,26,46,.08);}",
    ".inst-qr-frame{padding:3px;border-radius:6px;background:#ffffff;}",
    ".inst-qr svg{display:block;width:82px;height:82px;}",
    ".inst-qr-lbl{font-size:10.5px;font-weight:800;color:#ffffff;background:var(--ip-primary);padding:3px 9px;border-radius:999px;text-align:center;text-decoration:none;max-width:102px;word-break:break-word;}",
    ".inst-vocab{display:grid;grid-template-columns:1fr 1fr;gap:9px 12px;padding:4px 0;}",
    ".inst-vocab-item{display:flex;align-items:center;gap:9px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:6px 9px;}",
    ".inst-vocab-ic{width:32px;height:32px;display:grid;place-items:center;flex-shrink:0;}",
    ".inst-vocab-lbl{font-size:12.5px;font-weight:800;}",
    ".inst-sched{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;font-size:12px;line-height:1.38;}",
    ".inst-team{display:flex;justify-content:space-around;gap:10px;padding-top:4px;}",
    ".inst-member{display:flex;flex-direction:column;align-items:center;text-align:center;gap:4px;flex:1;}",
    ".inst-avatar{width:52px;height:52px;border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:17px;color:#ffffff;box-shadow:0 3px 8px rgba(12,26,46,.18);}",
    ".inst-m-name{font-size:12.5px;font-weight:800;}",
    ".inst-m-role{font-size:11px;color:#4d5b6e;}",
    ".inst-poster-foot{display:flex;justify-content:space-between;align-items:center;padding:9px 18px;background:var(--ip-primary);color:#dbe7f5;font-size:11px;font-weight:600;}",
    ".inst-foot-brand{display:inline-flex;align-items:center;gap:8px;color:#ffffff;font-weight:800;letter-spacing:.01em;}"
  ].join("\n");

  function injectPosterStyles() {
    if (document.getElementById("inst-poster-styles")) return;
    var s = document.createElement("style");
    s.id = "inst-poster-styles";
    s.textContent = POSTER_CSS;
    document.head.appendChild(s);
  }

  function downloadStandaloneHTML(edition) {
    var html = "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>" +
      esc("InSTALLments by NicCarroll.org: " + edition.vol + (edition.editionTag ? " " + edition.editionTag : "")) +
      "</title><style>*{box-sizing:border-box;}body{margin:0;padding:24px;background:#e4ebf4;display:flex;justify-content:center;}" +
      POSTER_CSS +
      "@page{size:letter portrait;margin:.2in;}@media print{body{background:#ffffff;padding:0;}.inst-poster{width:100%!important;min-height:10.4in!important;border:none!important;border-radius:0!important;box-shadow:none!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}}</style></head><body>" +
      renderPosterHTML(edition) +
      "</body></html>";
    var blob = new Blob([html], { type: "text/html" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    var slug = (edition.vol + "_" + (edition.editionTag || "installment")).toLowerCase().replace(/[^a-z0-9]+/g, "_");
    a.download = "installments_niccarroll_" + slug + ".html";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  /* Shrink a full letter size poster to fit a narrow screen. Uses a transform (not CSS zoom) so the
     poster scales like a picture: iPhone Safari enlarges small zoomed text on its own while keeping
     the line spacing small, which made the lines pile on top of each other. Negative margins give
     back the space the scaled poster no longer needs. Wide screens are untouched. */
  function fitPoster(p, avail) {
    if (!p) return;
    p.style.zoom = ""; p.style.transform = ""; p.style.transformOrigin = ""; p.style.marginRight = ""; p.style.marginBottom = "";
    p.style.flex = "none";
    var w = p.offsetWidth;
    if (!(avail > 0 && w > 0 && avail < w)) return;
    var s = avail / w, h = p.offsetHeight;
    p.style.transformOrigin = "top left";
    p.style.transform = "scale(" + s + ")";
    p.style.marginRight = (-w * (1 - s)) + "px";
    p.style.marginBottom = (-h * (1 - s)) + "px";
  }

  global.InstallmentsKit = {
    QRGen: QRGen,
    THEMES: POSTER_THEMES,
    renderPosterHTML: renderPosterHTML,
    injectPosterStyles: injectPosterStyles,
    downloadStandaloneHTML: downloadStandaloneHTML,
    fitPoster: fitPoster
  };
})(window);

/* Phones: when a poster opens in a pop up, shrink the full letter size poster to fit the screen
   instead of leaving it cut off on both sides. Wide screens are untouched. */
(function () {
  "use strict";
  function fit(dlg) {
    var body = dlg.querySelector(".inst-dlg-body"); if (!body) return;
    var cs = getComputedStyle(body), w = body.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    [].forEach.call(body.querySelectorAll(".inst-poster"), function (p) { window.InstallmentsKit.fitPoster(p, w); });
  }
  function watch() {
    [].forEach.call(document.querySelectorAll("dialog.inst-dlg"), function (dlg) {
      if (dlg.dataset.fit) return; dlg.dataset.fit = "1";
      var run = function () { if (dlg.open) requestAnimationFrame(function () { fit(dlg); }); };
      new MutationObserver(run).observe(dlg, { attributes: true, attributeFilter: ["open"], childList: true, subtree: true });
      window.addEventListener("resize", run);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch); else watch();
})();
