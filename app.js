
(function () {
"use strict";

/* ======================== PENGATURAN ======================== */
var API_BASE = "http://127.0.0.1:5000";   // alamat API Flask (app.py)
var POLL_MS  = 2000;                      // ambil data tiap 2 detik
var ZW = 10, ZD = 6.4, CELL_W = 12, CELL_D = 8.6, H = 6.4; // ukuran zona & tinggi plafon

var ST = {
  "AMAN":           { hex: 0x34d399, css: "#34d399", txt: "Aman" },
  "WASPADA":        { hex: 0xfbbf24, css: "#fbbf24", txt: "Waspada" },
  "BAHAYA":         { hex: 0xf87171, css: "#f87171", txt: "Bahaya" },
  "BELUM ADA DATA": { hex: 0x64748b, css: "#64748b", txt: "Belum ada data" }
};

function hitungStatus(suhu, asap) {          // aturan sama dengan backend (app.py)
  if (suhu > 45 || asap > 600) return "BAHAYA";
  if (suhu >= 35 || asap >= 300) return "WASPADA";
  return "AMAN";
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function $(id) { return document.getElementById(id); }
function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/* ======================== SCENE ======================== */
var canvas = $("c");
var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
var scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a1020);
scene.fog = new THREE.Fog(0x0a1020, 55, 120);
var camera = new THREE.PerspectiveCamera(45, 1, 0.1, 300);

scene.add(new THREE.AmbientLight(0x7d8fb8, 0.62));
scene.add(new THREE.HemisphereLight(0x9bbcff, 0x0b1220, 0.40));
var sun = new THREE.DirectionalLight(0xffffff, 0.85);
sun.position.set(12, 28, 16);
scene.add(sun);

/* ---- kamera orbit sederhana ---- */
var cam = { theta: 0.62, phi: 1.02, r: 34, target: new THREE.Vector3(0, 2.2, 0),
            goal: new THREE.Vector3(0, 2.2, 0), auto: true, idleSince: 0 };
function updateCamera() {
  cam.target.lerp(cam.goal, 0.06);
  var sp = Math.sin(cam.phi);
  camera.position.set(cam.target.x + cam.r * sp * Math.sin(cam.theta),
                      cam.target.y + cam.r * Math.cos(cam.phi),
                      cam.target.z + cam.r * sp * Math.cos(cam.theta));
  camera.lookAt(cam.target);
}
function resize() {
  var w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);

/* ---- interaksi pointer ---- */
var ptrs = {}, moved = 0, lastPinch = 0;
canvas.addEventListener("pointerdown", function (e) {
  canvas.setPointerCapture(e.pointerId);
  ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
  moved = 0; canvas.classList.add("drag"); cam.idleSince = performance.now();
});
canvas.addEventListener("pointermove", function (e) {
  var p = ptrs[e.pointerId]; if (!p) return;
  var ids = Object.keys(ptrs);
  if (ids.length === 2) {
    p.x = e.clientX; p.y = e.clientY;
    var a = ptrs[ids[0]], b = ptrs[ids[1]];
    var d = Math.hypot(a.x - b.x, a.y - b.y);
    if (lastPinch) cam.r = clamp(cam.r * (lastPinch / d), 12, 70);
    lastPinch = d; moved = 99; return;
  }
  var dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
  cam.theta -= dx * 0.006;
  cam.phi = clamp(cam.phi - dy * 0.005, 0.28, 1.5);
  cam.idleSince = performance.now();
});
function endPtr(e) {
  var wasClick = moved < 5 && ptrs[e.pointerId];
  delete ptrs[e.pointerId]; lastPinch = 0; canvas.classList.remove("drag");
  if (wasClick) pick(e.clientX, e.clientY);
}
canvas.addEventListener("pointerup", endPtr);
canvas.addEventListener("pointercancel", endPtr);
canvas.addEventListener("wheel", function (e) {
  e.preventDefault();
  cam.r = clamp(cam.r * (1 + Math.sign(e.deltaY) * 0.08), 12, 70);
  cam.idleSince = performance.now();
}, { passive: false });

/* ======================== TEKSTUR ======================== */
function makeSmokeTex() {
  var c = document.createElement("canvas"); c.width = c.height = 64;
  var g = c.getContext("2d"), gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,255,255,0.85)"); gr.addColorStop(0.5, "rgba(255,255,255,0.35)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
var smokeTex = makeSmokeTex();

/* ======================== DUNIA 3D ======================== */
var world = null, zones = [], pickables = [], selected = -1;

function disposeGroup(g) {
  g.traverse(function (o) {
    if (o.geometry) o.geometry.dispose();
    if (o.material) { if (o.material.map && o.material.map !== smokeTex) o.material.map.dispose(); o.material.dispose(); }
  });
}
function edgesOf(geo, color, opacity) {
  return new THREE.LineSegments(new THREE.EdgesGeometry(geo),
    new THREE.LineBasicMaterial({ color: color, transparent: true, opacity: opacity == null ? 0.8 : opacity }));
}

function buildWorld(n) {
  if (world) { scene.remove(world); disposeGroup(world); }
  world = new THREE.Group(); scene.add(world);
  zones = []; pickables = []; selected = -1;

  var cols = n <= 4 ? 2 : 3, rows = Math.ceil(n / cols);
  var W = cols * CELL_W + 2, D = rows * CELL_D + 2;

  /* lantai */
  var slab = new THREE.Mesh(new THREE.BoxGeometry(W, 0.3, D), new THREE.MeshStandardMaterial({ color: 0x101a2f, roughness: 0.9 }));
  slab.position.y = -0.15; world.add(slab);
  var grid = [];
  for (var gx = -W / 2; gx <= W / 2 + 0.01; gx += 2) grid.push(gx, 0.02, -D / 2, gx, 0.02, D / 2);
  for (var gz = -D / 2; gz <= D / 2 + 0.01; gz += 2) grid.push(-W / 2, 0.02, gz, W / 2, 0.02, gz);
  var gg = new THREE.BufferGeometry(); gg.setAttribute("position", new THREE.Float32BufferAttribute(grid, 3));
  world.add(new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0x1d3050, transparent: true, opacity: 0.55 })));
  var slabEdge = edgesOf(new THREE.BoxGeometry(W, 0.3, D), 0x3b5b8a, 0.9); slabEdge.position.y = -0.15; world.add(slabEdge);

  /* dinding (belakang & kiri transparan, sisi lain terbuka agar isi terlihat) */
  var wallMat = new THREE.MeshStandardMaterial({ color: 0x3b5b8a, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false });
  var back = new THREE.Mesh(new THREE.BoxGeometry(W, H, 0.2), wallMat); back.position.set(0, H / 2, -D / 2); world.add(back);
  var left = new THREE.Mesh(new THREE.BoxGeometry(0.2, H, D), wallMat); left.position.set(-W / 2, H / 2, 0); world.add(left);
  [back, left].forEach(function (w) { var e = edgesOf(w.geometry, 0x6b87b5, 0.55); e.position.copy(w.position); world.add(e); });

  /* tiang sudut */
  var colMat = new THREE.MeshStandardMaterial({ color: 0x27395c, roughness: 0.6 });
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) {
    var c = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, H, 12), colMat);
    c.position.set(s[0] * W / 2, H / 2, s[1] * D / 2); world.add(c);
  });

  /* rangka plafon (balok), plafon dibiarkan terbuka supaya isi gudang terlihat */
  var beamMat = new THREE.MeshStandardMaterial({ color: 0x4a6491, roughness: 0.5, metalness: 0.3 });
  for (var bz = -D / 2; bz <= D / 2 + 0.01; bz += D / (rows * 2)) {
    var bm = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, 0.16, 0.22), beamMat); bm.position.set(0, H, bz); world.add(bm);
  }
  for (var bx = -W / 2; bx <= W / 2 + 0.01; bx += W / (cols * 2)) {
    var bm2 = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, D + 0.4), beamMat); bm2.position.set(bx, H + 0.01, 0); world.add(bm2);
  }

  /* zona */
  for (var i = 0; i < n; i++) {
    var cx = ((i % cols) - (cols - 1) / 2) * CELL_W;
    var cz = (Math.floor(i / cols) - (rows - 1) / 2) * CELL_D;
    zones.push(buildZone(i, cx, cz));
  }
  cam.goal.set(0, 2.2, 0);
  cam.r = Math.max(34, Math.max(W, D) * 1.7);
}

function buildZone(idx, cx, cz) {
  var g = new THREE.Group(); g.position.set(cx, 0, cz); world.add(g);
  var rand = rng(idx * 97 + 11);
  var z = { idx: idx, group: g, cx: cx, cz: cz, data: { nama: "Zona " + String.fromCharCode(65 + idx), deskripsi: "", suhu: 0, asap: 0, status: "BELUM ADA DATA" },
            shownSuhu: 25, shownAsap: 0, N: 150 };

  /* alas zona + garis tepi */
  z.pad = new THREE.Mesh(new THREE.PlaneGeometry(ZW, ZD), new THREE.MeshBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.30, depthWrite: false }));
  z.pad.rotation.x = -Math.PI / 2; z.pad.position.y = 0.04; z.pad.userData.zone = idx; g.add(z.pad); pickables.push(z.pad);
  var bp = [new THREE.Vector3(-ZW / 2, 0.06, -ZD / 2), new THREE.Vector3(ZW / 2, 0.06, -ZD / 2), new THREE.Vector3(ZW / 2, 0.06, ZD / 2), new THREE.Vector3(-ZW / 2, 0.06, ZD / 2)];
  z.border = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(bp), new THREE.LineBasicMaterial({ color: 0x64748b }));
  g.add(z.border);
  z.selRing = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(bp.map(function (v) { return new THREE.Vector3(v.x * 1.04, 0.09, v.z * 1.06); })),
                                 new THREE.LineBasicMaterial({ color: 0xffffff }));
  z.selRing.visible = false; g.add(z.selRing);

  /* rak + kardus */
  var crateCols = [0x8b6b4a, 0x6f5a45, 0x3b5b8a, 0x5d6f8a, 0x7a6a52];
  var crateMats = crateCols.map(function (c) { return new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 }); });
  var postMat = new THREE.MeshStandardMaterial({ color: 0x2f4670, metalness: 0.4, roughness: 0.5 });
  var plankMat = new THREE.MeshStandardMaterial({ color: 0x4a6491, metalness: 0.3, roughness: 0.5 });
  [-1.7, 1.7].forEach(function (rz) {
    for (var lv = 0; lv < 3; lv++) {
      var y = 0.55 + lv * 1.15;
      var pl = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.1, 1.1), plankMat); pl.position.set(0, y, rz); g.add(pl);
      var x = -3.9;
      while (x < 3.7) {
        var w = 0.8 + rand() * 0.6, h = 0.45 + rand() * 0.5, d = 0.7 + rand() * 0.3;
        if (rand() > 0.12 && x + w < 4.1) {
          var cr = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), crateMats[Math.floor(rand() * crateMats.length)]);
          cr.position.set(x + w / 2, y + 0.05 + h / 2, rz + (rand() - 0.5) * 0.1); g.add(cr);
        }
        x += w + 0.08;
      }
    }
    [[-4.2, -0.5], [-4.2, 0.5], [4.2, -0.5], [4.2, 0.5]].forEach(function (p) {
      var po = new THREE.Mesh(new THREE.BoxGeometry(0.1, 3.7, 0.1), postMat); po.position.set(p[0], 1.85, rz + p[1]); g.add(po);
    });
  });

  /* sensor di bawah plafon */
  var sy = H - 0.55;
  var plate = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.1, 20), new THREE.MeshStandardMaterial({ color: 0x1f2a44 })); plate.position.y = H - 0.05; g.add(plate);
  var stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 8), new THREE.MeshStandardMaterial({ color: 0x1f2a44 })); stem.position.y = H - 0.3; g.add(stem);
  var body = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.24, 28), new THREE.MeshStandardMaterial({ color: 0x25324f, metalness: 0.5, roughness: 0.4 })); body.position.y = sy - 0.12; g.add(body);
  z.dome = new THREE.Mesh(new THREE.SphereGeometry(0.32, 24, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x64748b }));
  z.dome.position.y = sy - 0.24; z.dome.userData.zone = idx; g.add(z.dome); pickables.push(z.dome);
  z.light = new THREE.PointLight(0x64748b, 1.0, 11); z.light.position.set(0, sy - 0.7, 0); g.add(z.light);

  /* kerucut area deteksi + lingkaran di lantai */
  var ch = sy - 0.24;
  z.cone = new THREE.Mesh(new THREE.ConeGeometry(3.3, ch, 36, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.09, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
  z.cone.position.y = ch / 2; g.add(z.cone);
  z.disc = new THREE.Mesh(new THREE.CircleGeometry(3.3, 40),
    new THREE.MeshBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending }));
  z.disc.rotation.x = -Math.PI / 2; z.disc.position.y = 0.07; g.add(z.disc);

  /* asap (partikel naik ke plafon) */
  var pos = new Float32Array(z.N * 3), vel = new Float32Array(z.N), ph = new Float32Array(z.N);
  for (var k = 0; k < z.N; k++) {
    pos[k * 3] = (rand() - 0.5) * 7.2; pos[k * 3 + 1] = rand() * (H - 1.2) + 0.3; pos[k * 3 + 2] = (rand() - 0.5) * 4.6;
    vel[k] = 0.35 + rand() * 0.55; ph[k] = rand() * 6.28;
  }
  var sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  z.smoke = new THREE.Points(sg, new THREE.PointsMaterial({ map: smokeTex, size: 2.6, transparent: true, opacity: 0, depthWrite: false, color: 0xaab3c2, sizeAttenuation: true }));
  z.smoke.frustumCulled = false; z.smokeVel = vel; z.smokePh = ph; g.add(z.smoke);
  sg.setDrawRange(0, 0);

  /* tiang termometer */
  var tx = ZW / 2 - 0.45, tz = ZD / 2 - 0.35;
  var tube = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 3.4, 16), new THREE.MeshStandardMaterial({ color: 0x0b1220, transparent: true, opacity: 0.55 }));
  tube.position.set(tx, 1.8, tz); g.add(tube);
  var te = edgesOf(tube.geometry, 0x94a3b8, 0.5); te.position.copy(tube.position); g.add(te);
  z.thermoFill = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 1, 14), new THREE.MeshBasicMaterial({ color: 0x64748b }));
  z.thermoFill.position.set(tx, 0.2, tz); g.add(z.thermoFill);
  z.bulb = new THREE.Mesh(new THREE.SphereGeometry(0.26, 16, 12), new THREE.MeshBasicMaterial({ color: 0x64748b })); z.bulb.position.set(tx, 0.18, tz); g.add(z.bulb);

  /* label melayang */
  var lc = document.createElement("canvas"); lc.width = 560; lc.height = 170;
  z.lctx = lc.getContext("2d"); z.ltex = new THREE.CanvasTexture(lc);
  z.label = new THREE.Sprite(new THREE.SpriteMaterial({ map: z.ltex, transparent: true, depthTest: false, fog: false }));
  z.label.scale.set(5.6, 1.7, 1); z.label.position.set(0, H + 1.2, 0); z.label.renderOrder = 10; g.add(z.label);

  applyVisual(z);
  return z;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function drawLabel(z) {
  var d = z.data, s = ST[d.status] || ST["BELUM ADA DATA"], g = z.lctx;
  g.clearRect(0, 0, 560, 170);
  roundRect(g, 6, 6, 548, 158, 30); g.fillStyle = "rgba(10,16,32,0.84)"; g.fill();
  g.lineWidth = 5; g.strokeStyle = s.css; g.stroke();
  g.fillStyle = "#ffffff"; g.font = "bold 46px Segoe UI, Arial, sans-serif"; g.textBaseline = "alphabetic";
  g.fillText(d.nama, 30, 66);
  var tw = g.measureText(s.txt.toUpperCase()).width;
  g.font = "bold 28px Segoe UI, Arial, sans-serif";
  var bw = g.measureText(s.txt.toUpperCase()).width + 36;
  roundRect(g, 530 - bw, 28, bw, 48, 24); g.fillStyle = s.css; g.fill();
  g.fillStyle = "#0a1020"; g.fillText(s.txt.toUpperCase(), 530 - bw + 18, 62);
  g.fillStyle = "#cbd5e1"; g.font = "30px Segoe UI, Arial, sans-serif";
  var t = d.status === "BELUM ADA DATA" ? "menunggu data sensor…" : d.suhu.toFixed(1) + " °C   ·   " + Math.round(d.asap) + " ppm";
  g.fillText(t, 30, 130);
  z.ltex.needsUpdate = true;
}

function applyVisual(z) {
  var s = ST[z.data.status] || ST["BELUM ADA DATA"], c = s.hex;
  z.pad.material.color.setHex(c); z.border.material.color.setHex(c);
  z.dome.material.color.setHex(c); z.light.color.setHex(c);
  z.cone.material.color.setHex(c); z.disc.material.color.setHex(c);
  z.thermoFill.material.color.setHex(c); z.bulb.material.color.setHex(c);
  z.baseIntensity = z.data.status === "BAHAYA" ? 2.4 : z.data.status === "WASPADA" ? 1.6 : 1.0;
  drawLabel(z);
}

/* ======================== DATA ======================== */
/* Versi online (GitHub Pages) tidak punya backend, jadi langsung memakai mode DEMO tanpa mencoba menghubungi API */
var HOSTED = location.protocol === "https:" && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
var mode = "demo", forceDemo = HOSTED, alarms = [], lastAlarmKey = "";

function ingest(list) {
  if (!world || list.length !== zones.length) buildWorld(list.length);
  list.forEach(function (d, i) {
    var z = zones[i], old = z.data.status;
    var hasData = d.suhu !== null && d.suhu !== undefined;
    z.data = { nama: d.nama, deskripsi: d.deskripsi || "", suhu: hasData ? +d.suhu : 0, asap: hasData ? +d.asap : 0,
               status: hasData ? (d.status || hitungStatus(d.suhu, d.asap)) : "BELUM ADA DATA", waktu: d.waktu };
    applyVisual(z);
  });
  renderPanels();
}

function fetchJSON(path, ms) {
  var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, ms || 1500);
  return fetch(API_BASE + path, { signal: ctl.signal }).then(function (r) { clearTimeout(t); if (!r.ok) throw new Error(r.status); return r.json(); })
    .catch(function (e) { clearTimeout(t); throw e; });
}

function tick() {
  if (forceDemo) { demoStep(); return; }
  fetchJSON("/api/zona/terbaru").then(function (data) {
    setMode("live"); ingest(data);
    return fetchJSON("/api/alarm").then(function (al) { alarms = al.slice(0, 8).map(function (a) {
      return { zona: a.zona, jenis: a.jenis, nilai: a.nilai, waktu: (a.waktu || "").split("T")[1] || a.waktu }; }); renderPanels(); }).catch(function () {});
  }).catch(function () { setMode("demo"); demoStep(); });
}

/* ---------- simulasi (dipakai bila API belum menyala) ---------- */
var demo = { zs: [], forced: {}, event: null, nextEvent: 0 };
var DEMO_NAMES = [["Zona A", "Rak barang umum"], ["Zona B", "Area bongkar muat"], ["Zona C", "Rak bahan mudah terbakar"], ["Zona D", "Ruang penyimpanan dingin"]];
var TARGET = { AMAN: [28, 120], WASPADA: [40, 450], BAHAYA: [52, 720] };

function demoInit() {
  demo.zs = DEMO_NAMES.map(function (n) { return { nama: n[0], deskripsi: n[1], suhu: 27 + Math.random() * 4, asap: 90 + Math.random() * 60, status: "AMAN" }; });
  demo.nextEvent = Date.now() + 6000;
  var sel = $("selZone"); sel.innerHTML = demo.zs.map(function (z, i) { return "<option value='" + i + "'>" + z.nama + "</option>"; }).join("");
}
function demoStep() {
  if (!demo.zs.length) demoInit();
  var now = Date.now();
  if (!demo.event && now > demo.nextEvent) {
    var cand = demo.zs.map(function (_, i) { return i; }).filter(function (i) { return !(i in demo.forced); });
    if (cand.length) {
      var zi = cand[Math.floor(Math.random() * cand.length)];
      demo.event = { zi: zi, until: now + 14000, kind: Math.random() < 0.35 ? "BAHAYA" : "WASPADA" };
    }
    demo.nextEvent = now + 20000 + Math.random() * 12000;
  }
  if (demo.event && now > demo.event.until) demo.event = null;
  demo.zs.forEach(function (z, i) {
    var kind = demo.forced[i] || (demo.event && demo.event.zi === i ? demo.event.kind : "AMAN");
    var tg = TARGET[kind], ts = tg[0], ta = tg[1];
    if (kind === "AMAN") { ts = 28 + Math.sin(now / 9000 + i) * 2.5; ta = 120 + Math.sin(now / 7000 + i * 2) * 50; }
    z.suhu = lerp(z.suhu, ts, 0.45) + (Math.random() - 0.5) * 0.5;
    z.asap = Math.max(40, lerp(z.asap, ta, 0.45) + (Math.random() - 0.5) * 20);
    var prev = z.status; z.status = hitungStatus(z.suhu, z.asap);
    if (z.status === "BAHAYA" && prev !== "BAHAYA") {
      var jenis = z.suhu > 45 ? "Suhu" : "Asap", nilai = z.suhu > 45 ? z.suhu.toFixed(1) + " °C" : Math.round(z.asap) + " ppm";
      var t = new Date(); alarms.unshift({ zona: z.nama, jenis: jenis, nilai: nilai, waktu: t.toTimeString().slice(0, 8) }); alarms = alarms.slice(0, 8);
    }
  });
  ingest(demo.zs.map(function (z) { return { nama: z.nama, deskripsi: z.deskripsi, suhu: z.suhu, asap: z.asap, status: z.status }; }));
}

/* ======================== PANEL ======================== */
function setMode(m) {
  mode = m;
  var p = $("mode"); p.className = "pill " + m;
  $("modeTxt").textContent = m === "live" ? "LIVE · terhubung ke API" : (HOSTED ? "DEMO · versi online (data simulasi)" : "DEMO · data simulasi");
  $("demoBox").classList.toggle("show", m === "demo");
  $("btnDemo").classList.toggle("on", forceDemo);
  $("btnDemo").textContent = forceDemo ? "Coba API lagi" : "Mode Demo";
}
function pct(v, a, b) { return clamp((v - a) / (b - a) * 100, 0, 100); }

function renderPanels() {
  var html = "", cnt = { AMAN: 0, WASPADA: 0, BAHAYA: 0 }, worst = null;
  zones.forEach(function (z, i) {
    var d = z.data, s = ST[d.status] || ST["BELUM ADA DATA"], key = d.status === "BELUM ADA DATA" ? "NONE" : d.status;
    if (cnt[d.status] !== undefined) cnt[d.status]++;
    if (d.status === "BAHAYA" && !worst) worst = d;
    html += "<div class='zone " + (d.status === "BELUM ADA DATA" ? "" : d.status) + (i === selected ? " sel" : "") + "' data-i='" + i + "'>" +
      "<div class='zrow'><div><div class='zname'>" + d.nama + "</div><div class='zdesc'>" + (d.deskripsi || "") + "</div></div>" +
      "<span class='badge " + key + "'>" + s.txt.toUpperCase() + "</span></div>" +
      "<div class='meter'><div class='mlab'><span>🌡 Suhu</span><b>" + d.suhu.toFixed(1) + " °C</b></div>" +
      "<div class='bar'><i style='width:" + pct(d.suhu, 20, 60) + "%;background:" + s.css + "'></i></div></div>" +
      "<div class='meter'><div class='mlab'><span>💨 Asap</span><b>" + Math.round(d.asap) + " ppm</b></div>" +
      "<div class='bar'><i style='width:" + pct(d.asap, 0, 900) + "%;background:" + s.css + "'></i></div></div></div>";
  });
  $("zones").innerHTML = html;
  $("nA").textContent = cnt.AMAN; $("nW").textContent = cnt.WASPADA; $("nB").textContent = cnt.BAHAYA;
  $("alarms").innerHTML = alarms.length ? alarms.map(function (a) {
    var nilai = typeof a.nilai === "number" ? (a.jenis === "Suhu" ? a.nilai.toFixed(1) + " °C" : Math.round(a.nilai) + " ppm") : a.nilai;
    return "<div class='alarm'><b>" + a.zona + "</b> · " + a.jenis + " " + nilai + "<small>" + a.waktu + "</small></div>"; }).join("") :
    "<div class='empty'>Belum ada alarm. Semua zona terpantau.</div>";
  var b = $("banner");
  if (worst) { b.style.display = "block"; b.textContent = "⚠ BAHAYA — " + worst.nama + ": suhu " + worst.suhu.toFixed(1) + " °C, asap " + Math.round(worst.asap) + " ppm"; }
  else b.style.display = "none";
}

$("zones").addEventListener("click", function (e) {
  var el = e.target.closest(".zone"); if (el) select(+el.getAttribute("data-i"));
});
function select(i) {
  selected = (selected === i) ? -1 : i;
  zones.forEach(function (z, k) { z.selRing.visible = (k === selected); });
  if (selected >= 0) { cam.goal.set(zones[selected].cx * 0.7, 2.2, zones[selected].cz * 0.7); cam.r = Math.min(cam.r, 24); }
  else cam.goal.set(0, 2.2, 0);
  cam.idleSince = performance.now(); renderPanels();
}
var ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
function pick(x, y) {
  mouse.set((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  var hit = ray.intersectObjects(pickables, false)[0];
  if (hit) select(hit.object.userData.zone);
}

$("btnAuto").addEventListener("click", function () { cam.auto = !cam.auto; this.classList.toggle("on", cam.auto); });
$("btnAuto").classList.add("on");
$("btnDemo").addEventListener("click", function () { forceDemo = !forceDemo; setMode(mode); tick(); });
$("demoBox").addEventListener("click", function (e) {
  var f = e.target.getAttribute && e.target.getAttribute("data-f"); if (!f) return;
  var zi = +$("selZone").value;
  if (f === "AUTO") { demo.forced = {}; } else { demo.forced[zi] = f; }
  demoStep();
});

/* ======================== ANIMASI ======================== */
var clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  var dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
  if (cam.auto && performance.now() - cam.idleSince > 2500 && selected < 0) cam.theta += dt * 0.07;
  updateCamera();

  zones.forEach(function (z) {
    var d = z.data, danger = d.status === "BAHAYA", warn = d.status === "WASPADA";
    var pulse = danger ? 0.5 + 0.5 * Math.sin(t * 7) : warn ? 0.5 + 0.5 * Math.sin(t * 3) : 0.5 + 0.5 * Math.sin(t * 1.2);
    z.light.intensity = z.baseIntensity * (0.75 + 0.5 * pulse);
    z.cone.material.opacity = (danger ? 0.12 : 0.07) + pulse * (danger ? 0.12 : 0.04);
    z.disc.material.opacity = 0.10 + pulse * (danger ? 0.22 : 0.08);
    z.pad.material.opacity = 0.22 + (danger ? pulse * 0.25 : warn ? pulse * 0.10 : 0);

    /* termometer: tinggi isi mengikuti suhu (20–60 °C) */
    z.shownSuhu = lerp(z.shownSuhu, d.suhu || 20, 0.06);
    var hh = Math.max(0.05, pct(z.shownSuhu, 20, 60) / 100 * 3.0);
    z.thermoFill.scale.y = hh; z.thermoFill.position.y = 0.2 + hh / 2;

    /* asap: jumlah & kepekatan partikel mengikuti kadar asap */
    z.shownAsap = lerp(z.shownAsap, d.asap || 0, 0.05);
    var f = clamp((z.shownAsap - 150) / 650, 0, 1), cnt = Math.floor(f * z.N);
    z.smoke.geometry.setDrawRange(0, cnt);
    z.smoke.material.opacity = cnt ? 0.30 + 0.55 * f : 0;
    z.smoke.material.size = 3.0 + 1.8 * f;
    z.smoke.material.color.setHex(danger ? 0x8a8290 : 0xaab3c2);
    var pa = z.smoke.geometry.attributes.position, arr = pa.array;
    for (var k = 0; k < cnt; k++) {
      arr[k * 3 + 1] += z.smokeVel[k] * dt * (0.6 + f);
      arr[k * 3] += Math.sin(t * 0.8 + z.smokePh[k]) * dt * 0.25;
      if (arr[k * 3 + 1] > H - 0.9) { arr[k * 3 + 1] = 0.3 + Math.random() * 0.8; arr[k * 3] = (Math.random() - 0.5) * 7.2; arr[k * 3 + 2] = (Math.random() - 0.5) * 4.6; }
    }
    pa.needsUpdate = true;
    z.label.position.y = H + 1.2 + Math.sin(t * 1.4 + z.idx) * 0.1;
  });
  renderer.render(scene, camera);
}

setInterval(function () { $("clock").textContent = new Date().toTimeString().slice(0, 8); }, 500);

/* ======================== MULAI ======================== */
resize();
demoInit();
buildWorld(4);
ingest(demo.zs.map(function (z) { return { nama: z.nama, deskripsi: z.deskripsi, suhu: z.suhu, asap: z.asap, status: z.status }; }));
setMode("demo");
if (HOSTED) $("btnDemo").style.display = "none";
animate();
tick();
setInterval(tick, POLL_MS);
})();
