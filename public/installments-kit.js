/* Shared Weekly InSTALLments poster renderer and offline SVG QR code generator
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
      return '<svg viewBox="0 0 ' + dim + " " + dim + '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Scannable QR code"><rect width="' + dim + '" height="' + dim + '" fill="#FFFFFF"/><path d="' + d + '" fill="#0f1c2e"/></svg>';
    }

    return { toSVG: toSVG };
  })();

  var POSTER_THEMES = {
    "navy-amber": { name: "Navy and Amber", primary: "#0c1a2e", secondary: "#1f5f9e", accent: "#b45309", gold: "#d97706" },
    "district-green": { name: "District Green and Blue", primary: "#15803d", secondary: "#1d4ed8", accent: "#b91c1c", gold: "#d97706" },
    "campus-blue": { name: "Campus Royal Blue", primary: "#0b57d0", secondary: "#00639b", accent: "#b3261e", gold: "#0d9488" },
    "cyber-slate": { name: "Cybersecurity Slate", primary: "#1e293b", secondary: "#0369a1", accent: "#b91c1c", gold: "#d97706" }
  };

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function defaultLogoSVG(primary, gold) {
    return '<svg viewBox="0 0 120 120" width="54" height="54" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<rect width="120" height="120" rx="26" fill="' + primary + '"/>' +
      '<g transform="translate(8 12) scale(.86)" fill="none" stroke-linecap="round">' +
      '<path transform="translate(2 2)" stroke="' + gold + '" stroke-width="6" d="M104 22 C70 6 22 40 14 88 C11 108 30 112 48 104 C66 96 80 84 90 70"/>' +
      '<path transform="translate(6 8) scale(.9)" stroke="#FFFFFF" stroke-width="8" stroke-linejoin="miter" stroke-miterlimit="12" d="M20 88 C40 76 56 52 64 24 L58 94 C64 62 80 32 100 10"/>' +
      "</g></svg>";
  }

  function vocabIconSVG(kind, color) {
    if (kind === "waffle") {
      var rects = "";
      for (var r = 0; r < 3; r++) {
        for (var c = 0; c < 3; c++) {
          rects += '<rect x="' + (4 + c * 11) + '" y="' + (4 + r * 11) + '" width="8" height="8" rx="1.5" fill="' + color + '"/>';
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
    return '<svg viewBox="0 0 38 38" width="32" height="32"><circle cx="8" cy="19" r="4" fill="none" stroke="' + color + '" stroke-width="2.5"/><circle cx="19" cy="19" r="4" fill="none" stroke="' + color + '" stroke-width="2.5"/><circle cx="30" cy="19" r="4" fill="none" stroke="' + color + '" stroke-width="2.5"/></svg>';
  }

  function renderPosterHTML(edition, options) {
    options = options || {};
    var interactive = Boolean(options.interactive);
    var selectedId = options.selectedTileId || "";
    var theme = POSTER_THEMES[edition.theme] || POSTER_THEMES["navy-amber"];

    var logoMarkup = edition.logoDataUrl
      ? '<img src="' + esc(edition.logoDataUrl) + '" alt="' + esc(edition.orgName) + ' logo">'
      : defaultLogoSVG(theme.primary, theme.gold);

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
        inner += '<div class="inst-kicker">' + esc(tile.kicker) + "</div>";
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
          ? '<div class="inst-qr">' + QRGen.toSVG(tile.qrUrl.trim()) + '<a class="inst-qr-lbl" href="' + esc(tile.qrUrl.trim()) + '" target="_blank" rel="noopener">' + esc(tile.qrLabel || "Open Link") + "</a></div>"
          : "";
        inner += '<div class="inst-row"><div class="inst-col">' + textHTML + bulletsHTML + "</div>" + qrHTML + "</div>";
        if (tile.footerNote) {
          inner += '<div class="inst-foot-note">' + esc(tile.footerNote) + "</div>";
        }
      }

      return '<article class="' + classes.join(" ") + '"' + (interactive ? ' data-tile-id="' + esc(tile.id) + '"' : "") + ">" + inner + "</article>";
    }).join("");

    return '<div class="inst-poster" style="--ip-primary:' + theme.primary + ";--ip-secondary:" + theme.secondary + ";--ip-accent:" + theme.accent + ";--ip-gold:" + theme.gold + ';">' +
      '<div class="inst-head">' +
        '<div class="inst-head-top">' +
          '<div class="inst-org-wrap">' +
            '<div class="inst-logo">' + logoMarkup + "</div>" +
            '<div><div class="inst-org-name">' + esc(edition.orgName || "Weekly Tech Brief") + '</div><div class="inst-org-sub">' + esc(edition.orgSub || "EdTech, Tools, and Practical Tips") + "</div></div>" +
          "</div>" +
          '<div class="inst-leader">' +
            '<div class="inst-leader-name">' + esc(edition.leaderName || "Nic Carroll") + "</div>" +
            '<div class="inst-leader-role">' + esc(edition.leaderRole || "niccarroll.org/installments") + "</div>" +
          "</div>" +
        "</div>" +
        '<div class="inst-title-row">' +
          '<div class="inst-main-title">In<span class="inst-stall">STALL</span>ments by NicCarroll.org</div>' +
          '<div class="inst-vol-wrap">' +
            '<div class="inst-vol">' + esc(edition.vol || "Weekly Edition") + "</div>" +
            (edition.editionTag ? '<div class="inst-ed-tag">' + esc(edition.editionTag) + "</div>" : "") +
          "</div>" +
        "</div>" +
      "</div>" +
      '<div class="inst-grid">' + tilesMarkup + "</div>" +
      '<div class="inst-poster-foot"><span>Post in breakrooms, staff portals, or classrooms</span><span>InSTALLments by NicCarroll.org · niccarroll.org/installments.html</span></div>' +
    "</div>";
  }

  var POSTER_CSS = [
    ".inst-poster{--ip-primary:#0c1a2e;--ip-secondary:#1f5f9e;--ip-accent:#b45309;--ip-gold:#d97706;width:816px;min-height:1056px;background:#ffffff;color:#0f1c2e;border:3px solid var(--ip-primary);display:flex;flex-direction:column;font-family:'Public Sans',system-ui,-apple-system,sans-serif;overflow:hidden;box-shadow:0 12px 32px rgba(12,26,46,.16);}",
    ".inst-head{background:linear-gradient(135deg,#f4f6f9 0%,#e7edf5 60%,#f4f6f9 100%);border-bottom:3px solid var(--ip-primary);padding:14px 20px 12px;}",
    ".inst-head-top{display:flex;align-items:center;justify-content:space-between;gap:14px;}",
    ".inst-org-wrap{display:flex;align-items:center;gap:12px;}",
    ".inst-logo{width:56px;height:56px;display:flex;align-items:center;justify-content:center;flex-shrink:0;}",
    ".inst-logo img{max-width:100%;max-height:100%;object-fit:contain;}",
    ".inst-org-name{font-size:24px;font-weight:800;letter-spacing:.04em;color:#0f1c2e;line-height:1.08;text-transform:uppercase;}",
    ".inst-org-sub{font-size:12px;font-weight:700;letter-spacing:.14em;color:#4d5b6e;text-transform:uppercase;margin-top:2px;}",
    ".inst-leader{text-align:right;flex-shrink:0;}",
    ".inst-leader-name{font-size:14px;font-weight:800;color:#0f1c2e;}",
    ".inst-leader-role{font-size:12px;font-weight:600;color:#4d5b6e;}",
    ".inst-title-row{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-top:8px;padding-top:7px;border-top:1px dashed rgba(15,28,46,.18);}",
    ".inst-main-title{font-size:34px;font-weight:900;letter-spacing:-.02em;color:#0f1c2e;line-height:1.05;}",
    ".inst-stall{color:var(--ip-primary);}",
    ".inst-vol-wrap{text-align:right;}",
    ".inst-vol{font-size:15px;font-weight:800;color:#0f1c2e;}",
    ".inst-ed-tag{font-size:12.5px;font-weight:800;color:var(--ip-accent);}",
    ".inst-grid{display:grid;grid-template-columns:1fr 1fr;flex:1;}",
    ".inst-tile{padding:14px 16px;border-right:2px solid var(--ip-primary);border-bottom:2px solid var(--ip-primary);display:flex;flex-direction:column;gap:7px;background:#ffffff;}",
    ".inst-tile.inst-full{grid-column:1 / -1;border-right:none;}",
    ".inst-tile.inst-interactive:hover{outline:3px solid #1f5f9e;outline-offset:-3px;cursor:pointer;}",
    ".inst-tile.inst-selected{outline:3px solid #1f5f9e;outline-offset:-3px;background:#f5f9ff;}",
    ".inst-tile.inst-solid-blue{background:var(--ip-secondary);color:#ffffff;}",
    ".inst-tile.inst-solid-primary{background:var(--ip-primary);color:#ffffff;}",
    ".inst-tile.inst-soft-blue{background:#e8f2fc;}",
    ".inst-tile.inst-soft-alert{background:#fef2f2;}",
    ".inst-kicker{font-size:10.5px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:var(--ip-accent);text-align:center;}",
    ".inst-solid-blue .inst-kicker,.inst-solid-primary .inst-kicker{color:#fde68a;}",
    ".inst-tile-h{font-size:18px;font-weight:800;line-height:1.18;margin:0;text-align:center;text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:2px;}",
    ".inst-hc-primary{color:var(--ip-primary);}",
    ".inst-hc-secondary{color:var(--ip-secondary);}",
    ".inst-hc-accent{color:var(--ip-accent);}",
    ".inst-hc-dark{color:#0f1c2e;}",
    ".inst-hc-white{color:#ffffff;text-decoration:none;}",
    ".inst-tile-sub{font-size:13px;font-weight:700;margin:0;text-align:center;}",
    ".inst-row{display:flex;align-items:center;gap:12px;flex:1;}",
    ".inst-col{flex:1;min-width:0;}",
    ".inst-text{font-size:13px;margin:0 0 6px;line-height:1.4;}",
    ".inst-center{text-align:center;font-weight:600;}",
    ".inst-bullets{margin:0;padding-left:18px;font-size:12.8px;line-height:1.4;}",
    ".inst-bullets li{margin-bottom:4px;}",
    ".inst-foot-note{font-size:12px;font-weight:800;text-align:center;padding-top:4px;color:var(--ip-primary);}",
    ".inst-solid-blue .inst-foot-note,.inst-solid-primary .inst-foot-note{color:#fde68a;}",
    ".inst-keys{display:flex;align-items:center;justify-content:center;gap:8px;margin:6px 0;flex-wrap:wrap;}",
    ".inst-keycap{display:inline-flex;align-items:center;justify-content:center;min-width:44px;height:38px;padding:0 12px;border-radius:7px;background:linear-gradient(180deg,#f9fafb 0%,#e5e7eb 100%);border:1.5px solid #6b7280;box-shadow:0 3px 0 #4b5563;font-size:15px;font-weight:800;color:#0f1c2e;}",
    ".inst-plus{font-size:19px;font-weight:900;color:#0f1c2e;}",
    ".inst-qr{display:flex;flex-direction:column;align-items:center;gap:4px;flex-shrink:0;background:#ffffff;padding:6px;border-radius:8px;border:1px solid #d9e0e9;}",
    ".inst-qr svg{display:block;width:82px;height:82px;}",
    ".inst-qr-lbl{font-size:11px;font-weight:800;color:var(--ip-secondary);text-align:center;text-decoration:underline;max-width:98px;word-break:break-word;}",
    ".inst-vocab{display:grid;grid-template-columns:1fr 1fr;gap:10px 14px;padding:4px 0;}",
    ".inst-vocab-item{display:flex;align-items:center;gap:10px;}",
    ".inst-vocab-ic{width:34px;height:34px;display:grid;place-items:center;flex-shrink:0;}",
    ".inst-vocab-lbl{font-size:13px;font-weight:800;}",
    ".inst-sched{display:grid;grid-template-columns:1fr 1fr;gap:4px 14px;font-size:12.2px;line-height:1.38;}",
    ".inst-team{display:flex;justify-content:space-around;gap:10px;padding-top:4px;}",
    ".inst-member{display:flex;flex-direction:column;align-items:center;text-align:center;gap:4px;flex:1;}",
    ".inst-avatar{width:54px;height:54px;border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:18px;color:#ffffff;box-shadow:0 2px 6px rgba(0,0,0,.15);}",
    ".inst-m-name{font-size:12.5px;font-weight:800;}",
    ".inst-m-role{font-size:11px;color:#4d5b6e;}",
    ".inst-poster-foot{display:flex;justify-content:space-between;align-items:center;padding:7px 16px;background:#f4f6f9;font-size:11px;font-weight:700;color:#4d5b6e;}"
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
      "</title><style>*{box-sizing:border-box;}body{margin:0;padding:20px;background:#e9eef6;display:flex;justify-content:center;}" +
      POSTER_CSS +
      "@page{size:letter portrait;margin:.2in;}@media print{body{background:#ffffff;padding:0;}.inst-poster{width:100%!important;min-height:10.4in!important;box-shadow:none!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}}</style></head><body>" +
      renderPosterHTML(edition) +
      "</body></html>";
    var blob = new Blob([html], { type: "text/html" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    var slug = (edition.vol + "_" + (edition.editionTag || "installment")).toLowerCase().replace(/[^a-z0-9]+/g, "_");
    a.download = "installment_" + slug + ".html";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  global.InstallmentsKit = {
    QRGen: QRGen,
    THEMES: POSTER_THEMES,
    renderPosterHTML: renderPosterHTML,
    injectPosterStyles: injectPosterStyles,
    downloadStandaloneHTML: downloadStandaloneHTML
  };
})(window);
