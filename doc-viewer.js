/* ============================================================
   Marine HQ — in-app document viewer
   Intercepts any tap on a Google Drive FILE link and opens the
   document inside the app instead — Marine HQ header, no Google
   page. The file itself comes through the API (fn=docfile), which
   is vessel-scoped, so Drive link-sharing can stay switched OFF.
   Anything that isn't a Drive file link (folders, sheets, normal
   web pages) is left alone. If the viewer can't fetch or render a
   document it falls back to opening the original link.
   CREW APP COPY: opens only links marked data-priv (certificates and
   receipts), through fn=crewfile. Other links open as they always did.
   ============================================================ */
var MHQDoc = (function () {
  var CFG = { api: "", query: function () { return ""; } };
  var PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
  var PDFJS_WORKER = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  var overlay = null, pushedState = false;

  function init(opts) {
    opts = opts || {};
    if (opts.api) CFG.api = opts.api;
    if (opts.query) CFG.query = opts.query;
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", function () {
      if (overlay) close(false);
    });
  }

  // A Drive FILE id — never folders, docs or sheets.
  function driveFileId(u) {
    u = (u || "").toString();
    if (u.indexOf("drive.google.com") === -1) return "";
    if (u.indexOf("/folders/") !== -1) return "";
    var m = /\/file\/d\/([A-Za-z0-9_-]{20,})/.exec(u) ||
            /[?&]id=([A-Za-z0-9_-]{20,})/.exec(u);
    return m ? m[1] : "";
  }

  function onClick(ev) {
    if (ev.defaultPrevented || ev.button || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    var a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
    if (!a || !a.closest("[data-priv]")) return;
    var href = a.getAttribute("href") || "";
    var id = driveFileId(href);
    if (!id) return;
    ev.preventDefault();
    ev.stopPropagation();
    var title = (a.getAttribute("data-doc-title") || a.textContent || "Document")
      .replace(/[\u{1F300}-\u{1FAFF}✓]/gu, "")
      .replace(/\s+/g, " ").trim() || "Document";
    open(id, href, title);
  }

  function el(tag, css, html) {
    var e = document.createElement(tag);
    if (css) e.style.cssText = css;
    if (html !== undefined) e.innerHTML = html;
    return e;
  }

  function open(id, originalUrl, title) {
    if (overlay) close(false);
    overlay = el("div",
      "position:fixed;inset:0;z-index:99990;background:#0d1630;display:flex;flex-direction:column;");

    var header = el("div",
      "flex:0 0 auto;display:flex;align-items:center;gap:10px;padding:10px 14px;" +
      "background:#fff;border-bottom:3px solid #2980b9;box-shadow:0 2px 10px rgba(13,22,48,.25);");
    var tEl = el("div",
      "flex:1 1 auto;min-width:0;font:600 16.5px/1.3 Arial,sans-serif;color:#1a2b5c;" +
      "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;");
    tEl.textContent = title;
    var brand = el("div",
      "flex:0 0 auto;font:700 12.5px/1 Arial,sans-serif;letter-spacing:.14em;color:#8090b8;", document.documentElement.classList.contains("yz") ? "YACHTISEE" : "MARINE&nbsp;HQ");   // a boat the owner runs never sees our name
    var dl = el("button",
      "flex:0 0 auto;border:1px solid #d0d8ee;background:#f4f6fb;color:#1a2b5c;border-radius:8px;" +
      "font:600 14px Arial,sans-serif;padding:7px 10px;cursor:pointer;display:none;", "Download");
    var x = el("button",
      "flex:0 0 auto;border:0;background:#1a2b5c;color:#fff;border-radius:8px;" +
      "font:700 16px/1 Arial,sans-serif;padding:8px 12px;cursor:pointer;", "✕");
    x.setAttribute("aria-label", "Close document");
    header.appendChild(tEl); header.appendChild(brand); header.appendChild(dl); header.appendChild(x);

    var body = el("div",
      "flex:1 1 auto;overflow:auto;-webkit-overflow-scrolling:touch;padding:14px 10px 40px;text-align:center;");
    var msg = el("div",
      "margin:60px auto;max-width:320px;font:16px/1.6 Arial,sans-serif;color:#cdd6f0;",
      '<div style="font-size:30px;margin-bottom:10px">⏳</div>Opening ' +
      title.replace(/&/g, "&amp;").replace(/</g, "&lt;") + "…");
    body.appendChild(msg);

    overlay.appendChild(header); overlay.appendChild(body);
    document.body.appendChild(overlay);
    document.documentElement.style.overflow = "hidden";
    try { history.pushState({ mhqdoc: 1 }, ""); pushedState = true; } catch (e) { pushedState = false; }
    x.onclick = function () { close(true); };

    var q = "";
    try { q = CFG.query() || ""; } catch (e) {}
    q += logExtras();
    fetch(CFG.api + "?fn=crewfile&id=" + encodeURIComponent(id) + q + "&_=" + Date.now())
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!overlay) return;
        if (j && j.expired) { showLocked(body, msg, j.expired, j.name || title, j.preview, j.previewMime); return; }
        if (!j || !j.ok || !j.data) { fallback(originalUrl, j && j.error); return; }
        var bytes = b64ToBytes(j.data);
        var mime = j.mime || "application/pdf";
        wireDownload(dl, bytes, mime, j.name || title);
        if (/^image\//.test(mime)) { showImage(body, msg, bytes, mime); return; }
        showPdf(body, msg, bytes, function () { fallback(originalUrl, "render"); });
      })
      .catch(function () { fallback(originalUrl, "network"); });

    function fallback(url, why) {
      if (!overlay) return;
      if (/^not (your|signed)/.test(why || "")) {      // a real answer: Google would only refuse too
        msg.innerHTML = '<div style="font-size:30px;margin-bottom:10px">&#128274;</div>' +
          (/signed/.test(why) ? "Please sign in again to open this." : "This one is private. Only the person it belongs to and Marine HQ can open it.");
        return;
      }
      var w = null;
      try { w = window.open(url, "_blank"); } catch (e) {}
      if (w) { close(true); return; }
      msg.innerHTML = '<div style="font-size:30px;margin-bottom:10px">📄</div>' +
        "That document couldn’t be opened in the app just now." +
        '<div style="margin-top:14px"><a href="' + url + '" target="_blank" rel="noopener" ' +
        'style="color:#7fb4e8;font-weight:700">Try opening it directly</a></div>';
      if (why) { try { console.log("MHQDoc fallback:", why); } catch (e) {} }
    }
  }

  function close(viaButton) {
    if (!overlay) return;
    try { overlay.parentNode.removeChild(overlay); } catch (e) {}
    overlay = null;
    document.documentElement.style.overflow = "";
    if (viaButton && pushedState) { pushedState = false; try { history.back(); } catch (e) {} }
    else pushedState = false;
  }

  function b64ToBytes(b64) {
    var bin = atob(b64), n = bin.length, out = new Uint8Array(n);
    for (var i = 0; i < n; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // Device + "Marine HQ's own browser" for the Document Opens log.
  function logExtras() {
    var x = "";
    try {
      var dev = (typeof window.deviceNote === "function") ? window.deviceNote()
        : (navigator.userAgent || "").substring(0, 200);
      if (dev) x += "&device=" + encodeURIComponent(dev);
    } catch (e) {}
    try { if (localStorage.getItem("mhq_staff_device")) x += "&staff=1"; } catch (e) {}
    return x;
  }

  function wireDownload(btn, bytes, mime, name, onSave) {
    try {
      var blob = new Blob([bytes], { type: mime });
      var url = URL.createObjectURL(blob);
      btn.style.display = "";
      btn.onclick = function () {
        if (onSave) { try { onSave(); } catch (e) {} }
        var a = document.createElement("a");
        a.href = url; a.download = name || "document";
        document.body.appendChild(a); a.click();
        setTimeout(function () { try { document.body.removeChild(a); } catch (e) {} }, 500);
      };
    } catch (e) {}
  }

  // Subscription lapsed — the server sent no file, only the date. Show
  // three blurred stand-in pages (drawn here, nothing real behind them)
  // with the renew note on top. No Download button, no fallback link.
  function showLocked(body, msg, expired, name, preview, previewMime) {
    if (msg.parentNode) msg.parentNode.removeChild(msg);
    body.style.position = "relative";
    var wrapW = Math.min(body.clientWidth - 20, 900);
    // Document name stays readable so they know exactly what's waiting.
    if (name) {
      body.appendChild(el("div", "max-width:" + wrapW + "px;margin:0 auto 12px;color:#fff;" +
        "font:700 16.5px/1.4 Arial,sans-serif;text-align:center;",
        String(name).replace(/\.pdf$/i, "").replace(/</g, "&lt;")));
    }
    var pages = el("div", "pointer-events:none;user-select:none;");
    // Page 1 = the real page. The MHQ banner + title (top of the page)
    // and any photos (hero shots) stay clear; the words, tables and
    // figures are blurred. Photos are found by colour: a band of the page
    // that is mostly coloured pixels is a picture, grey/black on white is text.
    if (preview) {
      var real = el("div", "position:relative;width:" + wrapW + "px;max-width:100%;margin:0 auto 14px;background:#fff;" +
        "border-radius:4px;box-shadow:0 4px 18px rgba(0,0,0,.45);overflow:hidden;");
      var im = el("img", "display:block;width:100%;filter:blur(7px);transform:scale(1.03);");
      im.alt = "";
      im.onerror = function () { real.parentNode && real.parentNode.removeChild(real); };
      im.onload = function () { try { clearBands(real, im); } catch (e) {} };
      im.src = "data:" + (previewMime || "image/png") + ";base64," + preview;
      real.appendChild(im);
      pages.appendChild(real);
    }
    var fake = el("div", "filter:blur(7px);opacity:.85;");
    pages.appendChild(fake);
    for (var p = preview ? 1 : 0; p < 3; p++) {
      var pg = el("div", "width:" + wrapW + "px;max-width:100%;margin:0 auto 14px;background:#fff;" +
        "border-radius:4px;box-shadow:0 4px 18px rgba(0,0,0,.45);padding:28px 26px;box-sizing:border-box;" +
        "aspect-ratio:1/1.414;text-align:left;overflow:hidden;");
      pg.appendChild(el("div", "height:18px;width:55%;background:#1a2b5c;border-radius:3px;margin-bottom:20px;"));
      for (var l = 0; l < 22; l++) {
        var w = (l % 7 === 6) ? 40 : 70 + ((l * 37) % 28);
        pg.appendChild(el("div", "height:9px;width:" + w + "%;background:#b9c2d8;border-radius:2px;margin-bottom:11px;"));
      }
      fake.appendChild(pg);
    }
    body.appendChild(pages);
    var note = el("div",
      "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);width:min(340px,calc(100% - 32px));z-index:5;" +
      "background:#fff;border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.5);padding:24px 22px;" +
      "font:16px/1.6 Arial,sans-serif;color:#1a2b5c;text-align:center;");
    note.innerHTML = '<div style="font-size:30px;margin-bottom:8px">&#128274;</div>' +
      '<div style="font-weight:700;font-size:17.5px;margin-bottom:6px">Subscription expired' +
      (expired ? " on " + String(expired).replace(/</g, "&lt;") : "") + "</div>" +
      "Please contact admin to renew your subscription." +
      '<div style="margin-top:12px;font-size:15px"><a href="mailto:yachtsupport@marinehq.com.au" ' +
      'style="color:#2980b9;font-weight:700">yachtsupport@marinehq.com.au</a></div>';
    body.appendChild(note);
  }


  // Draw the clear parts of page 1 over the blurred copy: the top band
  // (banner + document title) and every band that looks like a photo.
  function clearBands(wrap, img) {
    var W = img.naturalWidth, H = img.naturalHeight;
    if (!W || !H) return;
    var sw = 120, sh = Math.round(120 * H / W);
    var c = document.createElement("canvas"); c.width = sw; c.height = sh;
    var x = c.getContext("2d"); x.drawImage(img, 0, 0, sw, sh);
    var d = x.getImageData(0, 0, sw, sh).data, rows = [];
    for (var y = 0; y < sh; y++) {
      var col = 0;
      for (var i = 0; i < sw; i++) {
        var k = (y * sw + i) * 4, r = d[k], g = d[k + 1], b = d[k + 2];
        var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        // coloured (photo/banner) = not white, not grey
        if (mx < 235 && (mx - mn) > 28) col++;
        else if (mx < 200 && mx > 40) col += 0.6; // dark photo areas
      }
      rows.push(col / sw);
    }
    var keep = [], top = Math.round(sh * 0.325);
    for (var y2 = 0; y2 < sh; y2++) keep.push(y2 < top);
    // smooth, then mark photo rows
    for (var y3 = 0; y3 < sh; y3++) {
      var s = 0, n = 0;
      for (var j = -3; j <= 3; j++) if (rows[y3 + j] != null) { s += rows[y3 + j]; n++; }
      if (s / n > 0.35) keep[y3] = true;
    }
    // drop tiny runs (a coloured table row is not a photo)
    var minRun = Math.round(sh * 0.06), y4 = 0;
    while (y4 < sh) {
      if (keep[y4] && y4 >= top) {
        var e = y4; while (e < sh && keep[e]) e++;
        if (e - y4 < minRun) for (var z = y4; z < e; z++) keep[z] = false;
        y4 = e;
      } else y4++;
    }
    var y5 = 0;
    while (y5 < sh) {
      if (!keep[y5]) { y5++; continue; }
      var e2 = y5; while (e2 < sh && keep[e2]) e2++;
      var band = el("div", "position:absolute;left:0;right:0;top:" + (y5 / sh * 100) + "%;height:" +
        ((e2 - y5) / sh * 100) + "%;background-image:url(" + img.src + ");background-size:100% " +
        (sh / (e2 - y5) * 100) + "%;background-position:0 " + (y5 / (sh - (e2 - y5)) * 100) + "%;");
      wrap.appendChild(band);
      y5 = e2;
    }
  }

  function showImage(body, msg, bytes, mime) {
    var blob = new Blob([bytes], { type: mime });
    var img = el("img",
      "max-width:100%;border-radius:6px;box-shadow:0 4px 18px rgba(0,0,0,.45);background:#fff;");
    img.onload = function () { if (msg.parentNode) msg.parentNode.removeChild(msg); };
    img.src = URL.createObjectURL(blob);
    body.appendChild(img);
  }

  function withPdfJs(cb, fail) {
    if (window.pdfjsLib) { cb(); return; }
    var s = document.createElement("script");
    s.src = PDFJS;
    s.onload = function () {
      try { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; } catch (e) {}
      cb();
    };
    s.onerror = fail;
    document.head.appendChild(s);
  }

  function showPdf(body, msg, bytes, fail) {
    withPdfJs(function () {
      window.pdfjsLib.getDocument({ data: bytes }).promise.then(function (pdf) {
        if (msg.parentNode) msg.parentNode.removeChild(msg);
        var dpr = Math.min(window.devicePixelRatio || 1, 2);
        var wrapW = Math.min(body.clientWidth - 20, 900);
        var pageNo = 1;
        function renderNext() {
          if (pageNo > pdf.numPages || !overlay) return;
          pdf.getPage(pageNo).then(function (page) {
            var vp1 = page.getViewport({ scale: 1 });
            var scale = wrapW / vp1.width;
            var vp = page.getViewport({ scale: scale * dpr });
            var c = document.createElement("canvas");
            c.width = vp.width; c.height = vp.height;
            c.style.cssText = "display:block;width:" + wrapW + "px;max-width:100%;margin:0 auto 14px;" +
              "border-radius:4px;box-shadow:0 4px 18px rgba(0,0,0,.45);background:#fff;";
            body.appendChild(c);
            page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise
              .then(function () { pageNo++; renderNext(); })
              .catch(function () { pageNo++; renderNext(); });
          }).catch(function () { pageNo++; renderNext(); });
        }
        renderNext();
      }).catch(fail);
    }, fail);
  }

  return { init: init, open: open, driveFileId: driveFileId };
})();
