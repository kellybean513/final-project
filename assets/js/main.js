/* =====================================================================
   Candied Images — main.js
   How it fits together:
     1. Setup & helpers        shortcuts, constants, shared state
     2. Theme                  light/dark toggle
     3. Drawing the skewer     one canvas routine used by pages 1 and 3 (and the download)
     4. Screens                showing one page at a time
     5. Page 1                 choose fruit / upload, number of pieces
     6. Page 2                 lasso crop
     7. Page 3                 drag-dip, eat, download
     8. Background             looping tanghulu drift
     9. Start                  load pictures, first draw
   ===================================================================== */
(() => {
  "use strict";

  /* ============ 1. SETUP & HELPERS ============ */
  const $ = (s, r = document) => r.querySelector(s);          // find one element
  const $$ = (s, r = document) => [...r.querySelectorAll(s)]; // find many elements

  const IMG = "./assets/img/";
  const W = 440, H = 960;      // size of the skewer canvas (internal pixels)
  const SKEWER_Y = 30;         // where the stick starts, from the top of the canvas
  const RIM = 11;              // thickness of the candy coating around each piece

  /* Syrup options: picture shown in the pot, plus colours used to coat the pieces
     (edge = the glassy outline, wash = a light tint over the fruit, a = tint strength) */
  const SYRUPS = {
    clear:    { src: "clear_syrup.webp",    edge: "#bfe0ef", wash: "#ffffff", a: .35 },
    hawthorn: { src: "hawthorn_syrup.webp", edge: "#e0555a", wash: "#d63b43", a: .28 },
    golden:   { src: "gold_syrup.webp",     edge: "#f2b13f", wash: "#f5a623", a: .28 }
  };

  /* Everything the app remembers while you use it */
  const state = {
    piece: "orange",   // which fruit is selected: strawberry | kiwi | orange | custom
    count: 4,          // number of pieces on the skewer
    custom: null,      // the user's final (cropped) image
    src: null,         // the user's uploaded image, before cropping
    syrup: "hawthorn", // selected syrup
    coated: false,     // has the skewer been dipped yet?
    coat: null,        // the pre-made candy-coated piece picture
    eaten: 0           // how many pieces have been eaten
  };
  const assets = {};                                   // preloaded pictures (fruits + skewer)
  const bite = new Audio("./assets/audio/bite.mp3");   // the bite sound

  /** Loads a picture; resolves with the image, or null if it fails. */
  const load = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  /** Makes a blank canvas of the given size. */
  const mk = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  /** [width, height] of an image or canvas. */
  const size = (p) => [p.naturalWidth || p.width, p.naturalHeight || p.height];
  /** The picture currently chosen for the skewer pieces. */
  const getPiece = () => (state.piece === "custom" ? state.custom : assets[state.piece]);

  /** Shows a short pop-up message at the bottom of the screen (also read aloud by screen readers). */
  let toastTimer;
  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3500);
  }
  /** Updates the instruction text on page 3 (also read aloud). */
  const say = (msg) => { $("#hint").textContent = msg; };

  /* ============ 2. THEME (light / dark) ============ */
  const root = document.documentElement;

  /** Applies a theme. The button's label always names the theme you'd switch TO. */
  const setTheme = (dark) => {
    root.dataset.theme = dark ? "dark" : "light";
    $("#theme").textContent = dark ? "Light mode" : "Dark mode";
  };
  setTheme(false);                                                                // always start in light mode
  $("#theme").addEventListener("click", () => setTheme(root.dataset.theme !== "dark"));   // toggle (not remembered between visits)

  /* ============ 3. DRAWING THE SKEWER ============ */

  /** Works out where each piece goes on the skewer.
      More pieces => each one is smaller and they sit closer together. */
  function layout(n, p) {
    const [w0, h0] = size(p), pw = 300 - (n - 3) * 24;           // target piece width shrinks as n grows
    const s = Math.min(pw / w0, pw * .95 / h0), w = w0 * s, h = h0 * s;
    const step = n > 1 ? Math.min(h * .75, (700 - h) / (n - 1)) : 0;   // vertical spacing (pieces overlap)
    const top = 80 + (700 - (step * (n - 1) + h)) / 2;           // centre the stack on the stick
    return Array.from({ length: n }, (_, i) => ({
      w, h, cx: W / 2 + (i % 2 ? 9 : -9),                        // alternate left/right wobble
      cy: top + h / 2 + step * i, rot: (i % 2 ? 1 : -1) * .09    // alternate small rotation
    }));
  }

  /** Returns a copy of a picture filled with one solid colour (keeping its shape). */
  function tint(p, color) {
    const [w, h] = size(p), c = mk(w, h), x = c.getContext("2d");
    x.drawImage(p, 0, 0); x.globalCompositeOperation = "source-in"; x.fillStyle = color; x.fillRect(0, 0, w, h);
    return c;
  }

  /** Builds the "candied" version of a piece: a coloured glassy outline stamped around the
      piece's shape, the piece on top, then a light colour wash over it. Made once per dip. */
  function makeCoat(p, w, h, key) {
    const S = SYRUPS[key], c = mk(Math.ceil(w + 2 * RIM), Math.ceil(h + 2 * RIM)), x = c.getContext("2d"), t = tint(p, S.edge);
    for (const rad of [RIM, RIM * .55]) for (let a = 0; a < 28; a++) {          // stamp the outline colour in a ring, twice
      const th = a / 28 * Math.PI * 2; x.drawImage(t, RIM + Math.cos(th) * rad, RIM + Math.sin(th) * rad, w, h);
    }
    x.drawImage(p, RIM, RIM, w, h);                                              // the fruit itself
    x.globalAlpha = S.a; x.drawImage(tint(p, S.wash), RIM, RIM, w, h);           // glossy colour wash
    return c;
  }

  /** Draws the skewer onto a canvas: stick first, then each piece top to bottom.
      Eaten pieces are skipped; coated pieces use the candy version. Returns the layout. */
  function render(cv, { coated = false, eaten = 0 } = {}) {
    const x = cv.getContext("2d"), p = getPiece(); x.clearRect(0, 0, W, H);
    if (!assets.skewer || !p) return null;
    x.drawImage(assets.skewer, (W - 32) / 2, SKEWER_Y);
    const L = layout(state.count, p), useCoat = coated && state.coat, img = useCoat ? state.coat : p, r = useCoat ? RIM : 0;
    L.forEach((q, i) => {
      if (i < eaten) return;                                                     // already eaten
      x.save(); x.translate(q.cx, q.cy); x.rotate(q.rot);
      x.drawImage(img, -q.w / 2 - r, -q.h / 2 - r, q.w + 2 * r, q.h + 2 * r); x.restore();
    });
    return L;
  }

  /* ============ 4. SCREENS ============ */
  const screens = { pick: $("#screen-pick"), crop: $("#screen-crop"), dip: $("#screen-dip") };
  // Browser-tab / screen-reader title for each page (changes when you move between pages)
  const titles = { pick: "Candied Images", crop: "Crop your image – Candied Images", dip: "Dip your skewer – Candied Images" };

  /** Shows one page and hides the others, runs that page's setup, and moves keyboard focus to its heading. */
  function show(name) {
    for (const k in screens) screens[k].hidden = k !== name;
    scrollTo(0, 0); document.title = titles[name];
    if (name === "pick") drawPreview();
    if (name === "crop") startCrop();
    if (name === "dip") startDip();
    $("[tabindex='-1']", screens[name]).focus({ preventScroll: true });
  }
  // Any button with data-go="pick" (the back arrows) returns to page 1
  $$("[data-go]").forEach((b) => b.addEventListener("click", () => show(b.dataset.go)));

  /* ============ 5. PAGE 1: CHOOSE IMAGE ============ */

  /** Redraws the preview skewer and updates its screen-reader description. */
  function drawPreview() {
    render($("#preview"));
    const name = state.piece === "custom" ? "your image" : state.piece;
    $("#preview").setAttribute("aria-label", `Skewer with ${state.count} pieces of ${name}`);
  }

  /** Selects a fruit (or the custom image) and highlights its button. */
  function select(k) {
    state.piece = k;
    $$("[data-piece]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.piece === k));
    drawPreview();
  }
  $$("[data-piece]").forEach((b) => b.addEventListener("click", () => select(b.dataset.piece)));

  // Slider: number of pieces
  $("#count").addEventListener("input", (e) => { state.count = +e.target.value; $("#countOut").textContent = state.count; drawPreview(); });
  // Upload button opens the hidden file picker
  $("#upload").addEventListener("click", () => $("#file").click());
  // Dip! goes to page 3 (only once the picture is ready)
  $("#dip").addEventListener("click", () => { if (getPiece()) show("dip"); });

  /** When a file is chosen: read it, shrink it to at most 1024px, then open the crop page. */
  $("#file").addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    const url = URL.createObjectURL(f), im = await load(url);
    if (!im) { URL.revokeObjectURL(url); toast("That file couldn't be opened. Try a PNG, JPG or WebP image."); return; }
    const k = Math.min(1, 1024 / Math.max(im.naturalWidth, im.naturalHeight));
    const c = mk(Math.max(1, Math.round(im.naturalWidth * k)), Math.max(1, Math.round(im.naturalHeight * k)));
    c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
    state.src = c; show("crop");
  });

  /* ============ 6. PAGE 2: LASSO CROP ============ */
  const cc = $("#cropCanvas"), cx = cc.getContext("2d");
  let pts = [];          // the points of the lasso the user has drawn: [[x, y], ...]
  let drawing = false;   // is the pointer currently down and drawing?
  let closed = false;    // has a finished lasso been drawn?

  /** Sizes the canvas to fit the uploaded image on screen and clears any old lasso. */
  function startCrop() {
    const big = innerWidth >= 1024;                                  // desktop gets a larger crop area
    const s = state.src, mw = Math.min(big ? 760 : 520, innerWidth - 32), mh = Math.max(220, innerHeight * (big ? .5 : .45)), k = Math.min(mw / s.width, mh / s.height);
    cc.width = Math.round(s.width * k); cc.height = Math.round(s.height * k); pts = []; closed = false; drawCrop();
  }
  /** Adds the lasso points to the current path (sc scales points, used when cutting at full size). */
  const trace = (ctx, sc = 1) => pts.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](p[0] * sc, p[1] * sc));

  /** Draws the image, then the lasso: a peach fill inside the shape and a dashed coral outline. */
  function drawCrop() {
    cx.clearRect(0, 0, cc.width, cc.height); cx.drawImage(state.src, 0, 0, cc.width, cc.height);
    if (pts.length < 2) return;
    cx.beginPath(); trace(cx); cx.closePath();                       // fill treats the path as closed even while drawing
    cx.fillStyle = "rgba(255, 190, 140, .5)"; cx.fill();
    cx.beginPath(); trace(cx); if (closed) cx.closePath();
    cx.lineJoin = "round"; cx.lineWidth = 3; cx.strokeStyle = "#ff6b6b"; cx.setLineDash([8, 6]); cx.stroke(); cx.setLineDash([]);
  }
  /** Pointer position converted to canvas coordinates. */
  const at = (e) => { const r = cc.getBoundingClientRect(); return [(e.clientX - r.left) * cc.width / r.width, (e.clientY - r.top) * cc.height / r.height]; };

  // Press = start a new lasso; move = extend it; release = finish it
  cc.addEventListener("pointerdown", (e) => { cc.setPointerCapture(e.pointerId); drawing = true; closed = false; pts = [at(e)]; drawCrop(); });
  cc.addEventListener("pointermove", (e) => {
    if (!drawing) return; const p = at(e), l = pts[pts.length - 1];
    if (Math.hypot(p[0] - l[0], p[1] - l[1]) > 2) { pts.push(p); drawCrop(); }   // ignore tiny movements
  });
  /** Finishes the lasso. Tiny scribbles or stray taps are thrown away. */
  const endDraw = () => {
    if (!drawing) return; drawing = false;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const big = pts.length > 8 && (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)) > 900;
    closed = big; if (!big) pts = []; drawCrop();
  };
  cc.addEventListener("pointerup", endDraw); cc.addEventListener("pointercancel", endDraw);

  $("#undo").addEventListener("click", () => { pts = []; closed = false; drawCrop(); });   // start the lasso over
  $("#swap").addEventListener("click", () => $("#file").click());                          // choose a different image

  /** Check button: cut out the lasso area (or keep the whole image if none was drawn),
      save it as the custom piece, add its thumbnail on page 1, and go back there. */
  $("#confirm").addEventListener("click", () => {
    let out = state.src;
    if (closed) {
      const s = state.src.width / cc.width, xs = pts.map((p) => p[0] * s), ys = pts.map((p) => p[1] * s);
      const bx = Math.max(0, Math.floor(Math.min(...xs))), by = Math.max(0, Math.floor(Math.min(...ys)));        // bounding box of the lasso
      const bw = Math.min(state.src.width, Math.ceil(Math.max(...xs))) - bx, bh = Math.min(state.src.height, Math.ceil(Math.max(...ys))) - by;
      out = mk(Math.max(1, bw), Math.max(1, bh));
      const x = out.getContext("2d"); x.translate(-bx, -by); x.beginPath(); trace(x, s); x.closePath(); x.clip(); x.drawImage(state.src, 0, 0);   // keep only what's inside the lasso
    }
    state.custom = out;
    const th = mk(96, 96), tx = th.getContext("2d"), [w, h] = size(out), k = Math.min(96 / w, 96 / h);          // small thumbnail for the button
    tx.drawImage(out, (96 - w * k) / 2, (96 - h * k) / 2, w * k, h * k);
    $("#customThumb").src = th.toDataURL(); $("[data-piece=custom]").hidden = false;
    select("custom"); show("pick");
  });

  /* ============ 7. PAGE 3: DIP, EAT, DOWNLOAD ============ */
  const sk = $("#skewer"), skc = $("#skewerCanvas"), pot = $("#pot"), syrupImg = $("#syrup"), again = $("#again"), dl = $("#download");
  let dx = 0, dy = 0;     // how far the skewer has been moved from its resting spot (px)
  let L = null;           // current piece layout (from render)
  let busy = false;       // true during the dip animation (ignores input)
  let drag = null;        // info about the drag in progress, or null

  /** Applies the skewer's movement to the page (CSS reads --dx / --dy). */
  const place = () => { sk.style.setProperty("--dx", dx + "px"); sk.style.setProperty("--dy", dy + "px"); };
  /** Turns on smooth movement briefly (used for dips and returning home, not for dragging). */
  function glide() { sk.classList.add("glide"); setTimeout(() => sk.classList.remove("glide"), 500); }
  /** Sends the skewer home: back to its resting spot and upright again. */
  function goHome() { sk.classList.remove("flat"); glide(); dx = dy = 0; place(); }

  /** Redraws the skewer and updates its screen-reader label to describe what it will do. */
  function draw() {
    L = render(skc, { coated: state.coated, eaten: state.eaten });
    const left = state.count - state.eaten;
    sk.setAttribute("aria-label", left
      ? `Skewer with ${left} ${left === 1 ? "piece" : "pieces"}. ` + (state.coated ? "Press Enter or click to take a bite, or D to dip again." : "Drag it into the pot, or press Enter or click to dip it.")
      : "Empty skewer");
  }
  /** Chooses a syrup: swaps the picture in the pot and highlights its tab. */
  function pickSyrup(k) {
    state.syrup = k; syrupImg.src = IMG + SYRUPS[k].src;
    $$("[data-syrup]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.syrup === k));
  }
  $$("[data-syrup]").forEach((b) => b.addEventListener("click", () => pickSyrup(b.dataset.syrup)));

  /** Resets page 3 to a fresh, un-dipped skewer. Runs every time the page is shown. */
  function startDip() {
    Object.assign(state, { coated: false, coat: null, eaten: 0 }); dx = dy = 0; busy = false; sk.classList.remove("flat"); place();
    pickSyrup(state.syrup); draw(); again.hidden = true; dl.disabled = true;
    say("Drag the skewer into the pot, or just click it, to candy it.");
  }

  /** Screen position of the middle of the fruit pieces, allowing for the skewer's rotation
      (it is rotated 90° when "flat", slightly tilted otherwise). */
  function piecesCenter() {
    const r = sk.getBoundingClientRect(), a = L[0], b = L[L.length - 1];
    const mid = ((a.cy - a.h / 2) + (b.cy + b.h / 2)) / 2;               // middle of the pieces, in canvas units
    const off = (mid - H / 2) * (skc.offsetHeight / H);                  // how far that is from the canvas centre, in screen px
    const th = (sk.classList.contains("flat") ? 90 : 10) * Math.PI / 180;
    return { x: r.left + r.width / 2 - off * Math.sin(th), y: r.top + r.height / 2 + off * Math.cos(th) };
  }
  /** Is the fruit currently over the syrup? */
  function overPot() {
    const p = piecesCenter(), s = syrupImg.getBoundingClientRect();
    return p.x > s.left && p.x < s.right && p.y > s.top && p.y < s.bottom;
  }

  /** The dip: lay the skewer on its side, slide it into the syrup, coat the pieces,
      then lift it out and stand it upright again. */
  function dip() {
    if (busy || !L || state.eaten >= state.count) return; busy = true;
    sk.classList.add("flat");                                            // on its side
    const p = piecesCenter(), s = syrupImg.getBoundingClientRect();
    glide(); dx += s.left + s.width / 2 - p.x; dy += s.top + s.height * .5 - p.y; place();   // move pieces to the middle of the syrup
    setTimeout(() => {
      state.coat = makeCoat(getPiece(), L[0].w, L[0].h, state.syrup); state.coated = true; draw();   // apply the candy coat
      setTimeout(() => {
        goHome(); busy = false; dl.disabled = false;
        say("Candied! Click the skewer to take a bite.");
      }, 500);
    }, 550);
  }

  /** Takes one bite: plays the sound and removes the top remaining piece.
      If the skewer hasn't been dipped yet, a plain click dips it instead (a no-drag alternative for
      people who can't or don't want to drag). */
  function eat() {
    if (busy) return;
    if (!state.coated) { dip(); return; }
    if (state.eaten >= state.count) return;
    state.eaten++; const a = bite.cloneNode(); a.play().catch(() => {}); draw();   // cloneNode lets quick clicks overlap sounds
    const left = state.count - state.eaten;
    if (left) say(`Crunch! ${left} ${left === 1 ? "piece" : "pieces"} left.`);
    else { say("All gone! Start over to make another."); again.hidden = false; again.focus(); }
  }

  /* --- Mouse / touch dragging --- */
  sk.addEventListener("pointerdown", (e) => {           // grab
    if (busy) return; sk.classList.remove("glide"); drag = { x: e.clientX, y: e.clientY, dx, dy, moved: false }; sk.setPointerCapture(e.pointerId); sk.classList.add("held");
  });
  sk.addEventListener("pointermove", (e) => {           // drag
    if (!drag) return; const mx = e.clientX - drag.x, my = e.clientY - drag.y;
    if (Math.hypot(mx, my) > 6) { drag.moved = true; sk.classList.add("flat"); }   // a real drag (not a click): lay it on its side
    if (drag.moved) { dx = drag.dx + mx; dy = drag.dy + my; place(); pot.classList.toggle("ready", overPot()); }
  });
  /** Let go: dip if over the syrup; a plain click eats; otherwise send it home upright. */
  const release = (e) => {
    if (!drag) return; const d = drag; drag = null; sk.classList.remove("held"); pot.classList.remove("ready");
    if (e.type === "pointercancel") { goHome(); return; }
    if (!d.moved) { eat(); return; }
    if (overPot()) dip(); else goHome();
  };
  sk.addEventListener("pointerup", release); sk.addEventListener("pointercancel", release);

  /* --- Keyboard: Enter/Space dips (first) then bites; D dips again. (A plain mouse click does the same, so dragging is never required.) --- */
  sk.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); state.coated ? eat() : dip(); }
    else if (e.key === "d" || e.key === "D") dip();
  });
  again.addEventListener("click", () => show("pick"));   // "Start over"

  /* --- Download --- */
  /** Crops a canvas down to the area that actually has something drawn on it. */
  function trim(c) {
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 8) {   // any non-transparent pixel
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const o = mk(x1 - x0 + 1, y1 - y0 + 1); o.getContext("2d").drawImage(c, -x0, -y0); return o;
  }
  /** Saves the skewer (as it looks right now) as a transparent PNG, then shows a confirmation.
      This needs the site served over http(s) — e.g. GitHub Pages or a local server. Opened straight
      from a file, browsers block reading the canvas and this shows an error message instead. */
  dl.addEventListener("click", () => {
    try {
      const c = mk(W, H); render(c, { coated: true, eaten: state.eaten });
      trim(c).toBlob((b) => {
        if (!b) { toast("Couldn't save the image. Please try again."); return; }
        const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = "candied-image.png";
        document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        toast("Image downloaded!");
      }, "image/png");
    } catch (err) { toast("Couldn't save the image. Run the site from a web server or GitHub Pages, not from a file."); }
  });

  /* ============ 8. BACKGROUND: LOOPING TANGHULU DRIFT ============ */
  const bg = $("#bg");
  /** Fills the background with tilted columns of tanghulu. Each column holds twice as many pictures
      as needed and scrolls up by half its height forever (see CSS), so it loops without a jump.
      Rebuilt when the window is resized so it always covers the screen. */
  function buildBg() {
    const unit = 320, speed = 22;                         // picture height + gap (px), drift speed (px per second)
    const cols = Math.ceil(innerWidth * 1.9 / 154) + 1, per = Math.ceil(innerHeight * 1.9 / unit) + 1;
    bg.textContent = "";
    for (let c = 0; c < cols; c++) {
      const col = document.createElement("div"); col.className = "col";
      col.style.animationDuration = (per * unit / speed) + "s";
      for (let i = 0; i < per * 2; i++) { const im = new Image(); im.src = IMG + "tanghulu.webp"; im.alt = ""; col.append(im); }
      bg.append(col);
    }
  }
  let bgTimer; addEventListener("resize", () => { clearTimeout(bgTimer); bgTimer = setTimeout(buildBg, 250); });   // wait until resizing stops
  buildBg();

  /* ============ 9. START ============ */
  // Load the fruit and skewer pictures, then draw the first preview
  Promise.all([["strawberry", "strawberry.webp"], ["kiwi", "kiwi.webp"], ["orange", "orange.webp"], ["skewer", "skewer.webp"]]
    .map(([k, f]) => load(IMG + f).then((i) => { assets[k] = i; }))).then(drawPreview);
})();
