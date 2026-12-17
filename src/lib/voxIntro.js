// Abertura 3D do Vox Studio (Three.js r128). Opções: theme "light"|"dark", onFinish, speed.
export function createVoxIntro(THREE, container, o) {
  const opt = Object.assign({
    title: 'Vox Studio', tagline: '', label: '', skipHint: 'Clique para pular',
    ink: '#07080d', violet: '#6d28d9', amber: '#d97706', theme: 'light', duration: 6.2, speed: 1, onFinish() {}
  }, o || {});
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), lerp = (a, b, k) => a + (b - a) * k;
  const outC = x => 1 - Math.pow(1 - x, 3), inC = x => x * x * x, io = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  const back = (x, c = 1.7) => 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2);
  const hex = h => new THREE.Color(h), mixc = (a, b, k) => '#' + hex(a).lerp(hex(b), clamp(k)).getHexString();

  const al = k => Math.round(clamp(k) * 255).toString(16).padStart(2, '0');
  const LG = opt.theme === 'light'; // tema claro com as cores do app
  const fcol = (v, f) => LG ? lerp(.88, v, clamp(f)) : v * f; // no tema claro, apaga suavemente para o tom do fundo sem pontos brancos
  if (!document.getElementById('vox-intro-css')) {
    const st = document.createElement('style'); st.id = 'vox-intro-css';
    st.textContent = `.vi{position:fixed;inset:0;z-index:9999;overflow:hidden;cursor:grab;touch-action:none;color:#f4f4f6;font-family:Inter,"Helvetica Neue",Arial,sans-serif}
.vi canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.vi .bl{filter:blur(16px) brightness(1.1);mix-blend-mode:screen;opacity:.3}
.vi-tag{position:absolute;left:6vw;top:56%;max-width:16ch;font-weight:800;font-size:clamp(20px,2.8vw,42px);line-height:1.02;letter-spacing:-.02em;text-shadow:2px 0 var(--v),-2px 0 var(--a)}
.vi-pct{position:absolute;right:6vw;top:36%;text-align:right;font-weight:800;font-size:clamp(34px,5.5vw,84px);line-height:1;font-variant-numeric:tabular-nums;letter-spacing:-.03em;text-shadow:2px 0 var(--v),-2px 0 var(--a)}
.vi-pct small{display:block;font-size:clamp(11px,1vw,14px);font-weight:600;letter-spacing:.02em;opacity:.6;text-shadow:none;margin-top:8px}
.vi-c{position:absolute;width:34px;height:34px;border:0 solid rgba(255,255,255,.38);opacity:0;transform:scale(1.4);transition:opacity 1s .6s,transform 1s .6s;pointer-events:none}.vi.on .vi-c{opacity:1;transform:none}.vi-c.a{left:56px;top:56px;border-width:2px 0 0 2px}.vi-c.b{right:56px;top:56px;border-width:2px 2px 0 0}.vi-c.c{left:56px;bottom:56px;border-width:0 0 2px 2px}.vi-c.d{right:56px;bottom:56px;border-width:0 2px 2px 0}
.vi.lt{color:#111}.vi.lt .vi-c{border-color:rgba(0,0,0,.4)}.vi.lt .vi-pct,.vi.lt .vi-tag{text-shadow:none}
.vi-skip{position:absolute;right:24px;top:20px;font-size:13px;opacity:.65;cursor:pointer;padding:6px 12px;border-radius:999px;border:1px solid currentColor;z-index:2}
@media (max-width:700px){.vi-tag{top:12%}.vi-pct{top:20%}}`;
    document.head.appendChild(st);
  }
  const root = document.createElement('div'); root.className = LG ? 'vi lt' : 'vi';
  root.style.setProperty('--v', opt.violet); root.style.setProperty('--a', opt.amber);
  root.innerHTML = `<div class="vi-tag"></div><div class="vi-pct" style="display:none">0%${opt.label ? `<small>${opt.label}</small>` : ''}</div><div class="vi-skip">${opt.skipHint}</div><i class="vi-c a"></i><i class="vi-c b"></i><i class="vi-c c"></i><i class="vi-c d"></i>`;
  const tagEl = root.querySelector('.vi-tag'), pctEl = root.querySelector('.vi-pct'), skipEl = root.querySelector('.vi-skip');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (e) {
    root.remove();
    opt.onFinish();
    return { skip() {}, dispose() {} };
  }
  const glCtx = renderer.getContext();
  const weak = opt.weak != null ? !!opt.weak : (() => {
    try {
      if (!glCtx) return true;
      const x = glCtx.getExtension('WEBGL_debug_renderer_info');
      const n = x ? String(glCtx.getParameter(x.UNMASKED_RENDERER_WEBGL) || '') : String(glCtx.getParameter(glCtx.RENDERER) || '');
      return /HD Graphics [2-5]\d{3}|HD Graphics$|SwiftShader|llvmpipe|softpipe|Microsoft Basic/i.test(n);
    } catch (e) { return false; }
  })();
  if (weak && opt.duration > 4.8) opt.duration = 4.8;
  renderer.setPixelRatio(weak ? 0.8 : Math.min(devicePixelRatio || 1, 2));
  if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace; else renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = LG ? .86 : .85;
  const bloom = document.createElement('canvas'); bloom.className = 'bl'; if (LG || weak) bloom.style.display = 'none'; const bx = bloom.getContext('2d');
  root.insertBefore(renderer.domElement, tagEl); root.insertBefore(bloom, tagEl); container.appendChild(root);

  // ambiente de estúdio neutro escuro com toque sutil violeta/âmbar para os reflexos
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 512; const g = cv.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 512); gr.addColorStop(0, '#44444e'); gr.addColorStop(.5, '#1c1c24'); gr.addColorStop(1, '#050509');
  g.fillStyle = gr; g.fillRect(0, 0, 1024, 512);
  [[60, 50, 260, 60, '#52525b'], [430, 20, 160, 130, '#6b7280'], [800, 70, 160, 50, '#3f3f46']].forEach(([x, y, w, h, c]) => { g.fillStyle = c; g.fillRect(x, y, w, h); });
  g.fillStyle = opt.amber; g.fillRect(640, 220, 90, 70); g.fillStyle = opt.violet; g.fillRect(180, 240, 110, 80);
  const tex = new THREE.CanvasTexture(cv); tex.mapping = THREE.EquirectangularReflectionMapping;
  const pm = new THREE.PMREMGenerator(renderer), env = pm.fromEquirectangular(tex).texture;
  const scene = new THREE.Scene(); scene.environment = env;
  // luzes reais: principal, contraluzes violeta/âmbar e luz central que pulsa nos impactos
  const keyL = new THREE.DirectionalLight(0xffffff, LG ? .38 : .4); keyL.position.set(3, 5, 6); scene.add(keyL);
  const vL = new THREE.PointLight(opt.violet, .65, 28, 2); vL.position.set(-6, 2, 4); scene.add(vL);
  const aL = new THREE.PointLight(opt.amber, .75, 28, 2); aL.position.set(6, -2, 4); scene.add(aL);
  const cL = new THREE.PointLight(0xffffff, .28, 14, 2); cL.position.set(0, 0, 3.2); scene.add(cL);
  const cam = new THREE.PerspectiveCamera(35, 1, .1, 100);
  const mk = (c, m, r, e) => new THREE.MeshStandardMaterial({ color: c, metalness: m, roughness: r, envMapIntensity: e });
  function rr(w, h, r) {
    const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
    s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
    s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
    s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s;
  }
  const ext = (sh, d, bv) => { const e = new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: true, bevelThickness: bv, bevelSize: bv, bevelSegments: 5, curveSegments: 20 }); e.translate(0, 0, -d / 2); return e; };

  // logo VoxFrame: quadrado escuro + barra grossa + barra fina (pontas quase retas)
  const logo = new THREE.Group(); scene.add(logo);
  const lm = new THREE.MeshPhysicalMaterial({ color: 0x15161c, metalness: .85, roughness: .2, clearcoat: 1, clearcoatRoughness: .08, envMapIntensity: 1 });
  const wm = new THREE.MeshStandardMaterial({ color: 0xf6f6f4, metalness: .1, roughness: .3, emissive: 0xffffff, emissiveIntensity: 0, envMapIntensity: .6 });
  const logoSq = new THREE.Mesh(ext(rr(2.0, 2.0, .46), .5, .07), lm); logoSq.userData.isLogo = true; logo.add(logoSq);
  const bT = new THREE.Mesh(ext(rr(.3, 1.1, .05), .12, .03), wm), bK = new THREE.Mesh(ext(rr(.16, 1.1, .04), .12, .03), wm);
  bT.position.set(-.29, 0, .34); bK.position.set(.3, 0, .34); bT.userData.isLogo = bK.userData.isLogo = true; logo.add(bT, bK);
  const halo = new THREE.Mesh(new THREE.CircleGeometry(2.3, 48), new THREE.MeshBasicMaterial({ color: opt.violet, transparent: true, opacity: 0 }));
  halo.position.z = -.6; halo.visible = false; logo.add(halo);
  const gyros = [];
  // blocos flutuando nos espaços vazios: uma peça para cada função do app, com ícone e cor
  const sqG = ext(rr(2.0, 2.0, .46), .5, .07), icG = new THREE.PlaneGeometry(1.5, 1.5), cardsG = new THREE.Group(); scene.add(cardsG);
  const cardMats = [], cardTex = [];
  function drawIcon(kind, ink) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 256; const c = cv.getContext('2d');
    c.strokeStyle = c.fillStyle = ink; c.lineWidth = 18; c.lineCap = c.lineJoin = 'round';
    const star = (x, y, r) => { c.beginPath(); c.moveTo(x, y - r); c.quadraticCurveTo(x, y, x + r, y); c.quadraticCurveTo(x, y, x, y + r); c.quadraticCurveTo(x, y, x - r, y); c.quadraticCurveTo(x, y, x, y - r); c.fill(); };
    const head = (a, R) => { const px = 128 + R * Math.cos(a), py = 128 + R * Math.sin(a), tx = -Math.sin(a), ty = Math.cos(a), nx = Math.cos(a), ny = Math.sin(a);
      c.beginPath(); c.moveTo(px + tx * 30, py + ty * 30); c.lineTo(px + nx * 24, py + ny * 24); c.lineTo(px - nx * 24, py - ny * 24); c.closePath(); c.fill(); };
    if (kind === 'wave') [[60, 40], [94, 90], [128, 140], [162, 80], [196, 50]].forEach(([x, h]) => { c.beginPath(); c.moveTo(x, 128 - h / 2); c.lineTo(x, 128 + h / 2); c.stroke(); });
    if (kind === 'video') { c.strokeRect(46, 70, 164, 116); c.beginPath(); c.moveTo(112, 102); c.lineTo(112, 154); c.lineTo(156, 128); c.closePath(); c.fill(); }
    if (kind === 'live') { c.beginPath(); c.arc(128, 128, 14, 0, 7); c.fill(); [48, 88].forEach(R => { c.beginPath(); c.arc(128, 128, R, -.8, .8); c.stroke(); c.beginPath(); c.arc(128, 128, R, Math.PI - .8, Math.PI + .8); c.stroke(); }); }
    if (kind === 'music') { c.beginPath(); c.arc(92, 180, 28, 0, 7); c.fill(); c.beginPath(); c.moveTo(120, 180); c.lineTo(120, 66); c.quadraticCurveTo(190, 74, 184, 130); c.stroke(); }
    if (kind === 'sparkle') { star(108, 146, 84); star(184, 70, 38); }
    if (kind === 'erase') { c.save(); c.translate(128, 128); c.rotate(-.7); c.strokeRect(-62, -36, 124, 72); c.beginPath(); c.moveTo(-6, -36); c.lineTo(-6, 36); c.stroke(); c.restore(); }
    if (kind === 'image') { c.strokeRect(52, 68, 152, 120); c.beginPath(); c.arc(100, 106, 14, 0, 7); c.fill(); c.beginPath(); c.moveTo(60, 180); c.lineTo(105, 132); c.lineTo(135, 160); c.lineTo(160, 136); c.lineTo(196, 180); c.stroke(); }
    if (kind === 'mic') { c.beginPath(); c.arc(128, 88, 26, Math.PI, 0); c.lineTo(154, 118); c.arc(128, 118, 26, 0, Math.PI); c.closePath(); c.stroke(); c.beginPath(); c.arc(128, 118, 52, 0, Math.PI); c.stroke(); c.beginPath(); c.moveTo(128, 170); c.lineTo(128, 200); c.moveTo(100, 200); c.lineTo(156, 200); c.stroke(); }
    if (kind === 'sliders') { [[80, 100], [128, 150], [176, 120]].forEach(([x, y]) => { c.beginPath(); c.moveTo(x, 58); c.lineTo(x, 198); c.stroke(); c.beginPath(); c.arc(x, y, 20, 0, 7); c.fill(); }); }
    if (kind === 'dialog') { [95, 165].forEach(x => { c.beginPath(); c.arc(x, 92, 24, 0, 7); c.fill(); c.beginPath(); c.arc(x, 196, 42, Math.PI, 0); c.stroke(); }); }
    if (kind === 'cycle') { c.beginPath(); c.arc(128, 128, 60, -2.6, .3); c.stroke(); c.beginPath(); c.arc(128, 128, 60, .54, 3.44); c.stroke(); head(.3, 60); head(.3 + Math.PI, 60); }
    const tx = new THREE.CanvasTexture(cv); cardTex.push(tx); return tx;
  }
  const fnDef = [['wave', '#0284c7'], ['music', '#d97706'], ['image', '#6d28d9'], ['mic', '#6d28d9'], ['video', '#059669'], ['live', '#0284c7'], ['sparkle', '#e11d48'], ['erase', '#059669'], ['sliders', '#d97706'], ['dialog', '#0284c7'], ['cycle', '#059669']];
  const cardDef = [[-.78, .25, -3, .9], [-.55, .8, -5, .8], [-.9, .62, -1, .55], [-.3, .52, -4, .7], [-.15, .88, -6, .6],
    [.7, -.7, -2, .95], [.28, -.62, -4, .7], [.92, -.38, -5, .65], [.5, -.9, 0, .5], [-.7, -.8, -3, .8], [-.42, -.9, -6, .6]];
  const cards = cardDef.map(([u, v, z, s], i) => {
    const [kind, col] = fnDef[i], g = new THREE.Group();
    const bm = new THREE.MeshPhysicalMaterial({ color: col, metalness: .25, roughness: .28, clearcoat: 1, clearcoatRoughness: .1, envMapIntensity: .7 });
    const im = new THREE.MeshBasicMaterial({ map: drawIcon(kind, '#e4e4e7'), transparent: true, color: 0xe4e4e7, toneMapped: false }); cardMats.push(bm, im);
    const box = new THREE.Mesh(sqG, bm), ic = new THREE.Mesh(icG, im); ic.position.z = .335;
    box.userData.cardIdx = ic.userData.cardIdx = i;
    g.add(box, ic);
    g.scale.setScalar(.001); cardsG.add(g); return { g, col, u, v, z, s, ph: i * 1.7, rz: Math.sin(i * 2.3) * .25, hov: 0, spin: 0, spinVel: 0, kick: 0 };
  });

  // letras 3D extrudadas no mesmo estilo dos blocos/logo: flutuam na cena e depois se juntam no centro
  function makeGlyphShapes(ch) {
    const s = new THREE.Shape();
    if (ch === 'V') {
      s.moveTo(-.43, .50); s.lineTo(-.11, -.50); s.lineTo(.11, -.50);
      s.lineTo(.43, .50); s.lineTo(.22, .50); s.lineTo(0, -.22); s.lineTo(-.22, .50); s.closePath();
      return [s];
    }
    if (ch === 'o') {
      s.absellipse(0, -.13, .36, .37, 0, Math.PI * 2, false, 0);
      const h = new THREE.Path(); h.absellipse(0, -.13, .17, .19, 0, Math.PI * 2, true, 0); s.holes.push(h);
      return [s];
    }
    if (ch === 'x') {
      s.moveTo(-.34, .24); s.lineTo(-.12, -.13); s.lineTo(-.34, -.50);
      s.lineTo(-.14, -.50); s.lineTo(0, -.26); s.lineTo(.14, -.50);
      s.lineTo(.34, -.50); s.lineTo(.12, -.13); s.lineTo(.34, .24);
      s.lineTo(.14, .24); s.lineTo(0, 0); s.lineTo(-.14, .24); s.closePath();
      return [s];
    }
    if (ch === 'S') {
      const sp = [];
      for (let i = 0; i <= 18; i++) { const a = .32 + (i / 18) * (Math.PI * 1.0); sp.push([Math.cos(a) * .23, .21 + Math.sin(a) * .21]); }
      for (let i = 0; i <= 18; i++) { const a = Math.PI * .38 - (i / 18) * (Math.PI * 1.23); sp.push([Math.cos(a) * .24, -.21 + Math.sin(a) * .21]); }
      const hw = .092, L = [], R = [];
      for (let i = 0; i < sp.length; i++) {
        const p0 = sp[Math.max(0, i - 1)], p1 = sp[Math.min(sp.length - 1, i + 1)];
        let dx = p1[0] - p0[0], dy = p1[1] - p0[1], len = Math.hypot(dx, dy) || 1;
        dx /= len; dy /= len;
        L.push([sp[i][0] - dy * hw, sp[i][1] + dx * hw]);
        R.push([sp[i][0] + dy * hw, sp[i][1] - dx * hw]);
      }
      s.moveTo(L[0][0], L[0][1]);
      for (let i = 1; i < L.length; i++) s.lineTo(L[i][0], L[i][1]);
      for (let i = R.length - 1; i >= 0; i--) s.lineTo(R[i][0], R[i][1]);
      s.closePath();
      return [s];
    }
    if (ch === 't') {
      s.moveTo(-.09, .44); s.lineTo(.09, .44); s.lineTo(.09, .24); s.lineTo(.24, .24);
      s.lineTo(.24, .08); s.lineTo(.09, .08); s.lineTo(.09, -.28); s.lineTo(.14, -.34);
      s.lineTo(.24, -.34); s.lineTo(.24, -.50); s.lineTo(.04, -.50); s.lineTo(-.09, -.36);
      s.lineTo(-.09, .08); s.lineTo(-.22, .08); s.lineTo(-.22, .24); s.lineTo(-.09, .24); s.closePath();
      return [s];
    }
    if (ch === 'u') {
      s.moveTo(-.33, .24); s.lineTo(-.33, -.17);
      s.absarc(0, -.17, .33, Math.PI, Math.PI * 2, false);
      s.lineTo(.33, .24); s.lineTo(.14, .24); s.lineTo(.14, -.17);
      s.absarc(0, -.17, .14, 0, Math.PI, true);
      s.lineTo(-.14, .24); s.closePath();
      return [s];
    }
    if (ch === 'd') {
      s.moveTo(.36, .50); s.lineTo(.17, .50); s.lineTo(.17, .17);
      s.absellipse(-.02, -.13, .34, .37, .96, Math.PI * 1.66, false, 0);
      s.lineTo(.17, -.50); s.lineTo(.36, -.50); s.closePath();
      const h = new THREE.Path(); h.absellipse(-.02, -.13, .16, .19, 0, Math.PI * 2, true, 0); s.holes.push(h);
      return [s];
    }
    s.moveTo(-.09, -.50); s.lineTo(.09, -.50); s.lineTo(.09, .24); s.lineTo(-.09, .24); s.closePath();
    const d = new THREE.Shape(); d.absarc(0, .40, .105, 0, Math.PI * 2, false);
    return [s, d];
  }
  const lettersG = new THREE.Group(); scene.add(lettersG);
  const letterMats = [], glyphCache = {};
  const letterSpec = [
    ['V', .92, 0.0, 2.5, -2.4], ['o', .80, 0.7, 2.6, -3.2], ['x', .76, 1.4, 2.4, -2.8],
    [' ', .44, 0, 0, 0],
    ['S', .80, 2.1, 2.7, -3.4], ['t', .56, 2.8, 2.3, -2.6], ['u', .76, 3.5, 2.6, -3.1],
    ['d', .80, 4.2, 2.4, -2.7], ['i', .34, 4.9, 2.5, -3.3], ['o', .80, 5.6, 2.3, -2.5]
  ];
  const totalWordW = letterSpec.reduce((acc, s) => acc + s[1], 0);
  let wordCursor = -totalWordW / 2;
  const letters = [];
  const letterMat = new THREE.MeshPhysicalMaterial({
    color: 0x111218, metalness: .85, roughness: .18,
    clearcoat: 1, clearcoatRoughness: .07, envMapIntensity: LG ? 1.05 : 1.45
  });
  letterMats.push(letterMat);
  letterSpec.forEach(([ch, adv, ang, rad, z], idx) => {
    const tx = wordCursor + adv / 2; wordCursor += adv;
    if (ch === ' ') return;
    if (!glyphCache[ch]) glyphCache[ch] = ext(makeGlyphShapes(ch), .26, .045);
    const m = new THREE.Mesh(glyphCache[ch], letterMat);
    m.userData.letterIdx = letters.length;
    m.scale.setScalar(.001); lettersG.add(m);
    letters.push({ g: m, ang, rad, z, tx, ph: idx * 1.35 + .4, rz: Math.sin(idx * 2.1 + .4) * .25, hov: 0, spin: 0, spinVel: 0 });
  });

  // enxame de barras (versões em miniatura das barras da logo): esfera -> anel
  const barGeo = ext(rr(1, 1, .3), 1, .12); // barra com quinas chanfradas
  const N = 180, sm = mk(0xffffff, .52, .36, .75);
  const mesh = new THREE.InstancedMesh(barGeo, sm, N); const grp = new THREE.Group(); grp.add(mesh); scene.add(grp);
  const UP = new THREE.Vector3(0, 1, 0), golden = Math.PI * (3 - Math.sqrt(5)), acc = ['#6d28d9', '#0284c7', '#d97706', '#059669', '#e11d48'].map(h => hex(h)), neu = ['#050507', '#0e0e12', '#18181b', '#27272e', '#3a3a44', '#52525e'].map(h => hex(h)), neuD = neu, pur = ['#4c1d95', '#5b21b6', '#6d28d9', '#7c3aed', '#8b5cf6'].map(h => hex(h)), dark = hex('#08080c'), origPal = [hex(opt.violet), hex(opt.amber), hex('#e8f0ff')], origDark = hex('#101116');
  const bars = [], V = new THREE.Vector3(), Q = new THREE.Quaternion(), M = new THREE.Matrix4(), S = new THREE.Vector3(), C = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const y = 1 - (i + .5) / N * 2, r = Math.sqrt(1 - y * y), th = i * golden, dir = new THREE.Vector3(Math.cos(th) * r, y, Math.sin(th) * r);
    const a = (i % 90) / 90 * Math.PI * 2 + (i < 90 ? 0 : Math.PI / 90), rd = new THREE.Vector3(Math.cos(a), Math.sin(a), 0), rn = Math.random();
    bars.push({ dir, rd, a, z: i < 90 ? .28 : -.28, Ls: .35 + Math.random() * .6, Lr: .45 + Math.random() * 1, w: [.08, .13, .2, .28][i % 4],
      sd: new THREE.Vector3(Math.random() - .5, Math.random() - .5, Math.random() - .2).normalize().multiplyScalar(8 + Math.random() * 7),
      q0: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6)),
      qs: new THREE.Quaternion().setFromUnitVectors(UP, dir), qr: new THREE.Quaternion().setFromUnitVectors(UP, rd),
      d: Math.random() * .8, d2: Math.random() * .5, ph: Math.random() * 6.28, sp: 2 + Math.random() * 3,
      to: rn < .18 ? pur[Math.floor((rn / .18) * pur.length)] : rn < .56 ? neuD[rn < .37 ? 0 : 1] : neuD[2 + Math.floor(((rn - .56) / .44) * 4)] });
    mesh.setColorAt(i, dark);
  }
  // fita de onda sonora 3D (barras que ondulam como uma voz)
  const MT = 32, strip = new THREE.InstancedMesh(barGeo, mk(0xffffff, .55, .28, .9), MT); scene.add(strip);
  const stripGlow = new THREE.InstancedMesh(new THREE.BoxGeometry(.13, 1, .13), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: LG ? 0 : .1, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), MT); scene.add(stripGlow);
  for (let i = 0; i < MT; i++) { strip.setColorAt(i, origDark); stripGlow.setColorAt(i, origDark); }
  const pt = new THREE.Vector3(), pt2 = new THREE.Vector3();
  let rw = 9, rh = 1, rb = 2.2, rang = .35;
  const ZA = new THREE.Vector3(0, 0, 1);
  function ribbonPt(s, t, flat, out) {
    out.set(lerp(-rw, rw, s), -rb + lerp(-rh, rh, s) + Math.sin(s * 4 - t * 1.4) * .9 * (1 - flat), -1.4 + Math.sin(s * 3.2 + t * .9) * .3 * (1 - flat)); return out;
  }

  // textura de brilho redondo para faíscas e cometas
  const gc = document.createElement('canvas'); gc.width = gc.height = 64; const gg = gc.getContext('2d');
  const grd = gg.createRadialGradient(32, 32, 0, 32, 32, 32); grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(.35, 'rgba(255,255,255,.55)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  gg.fillStyle = grd; gg.fillRect(0, 0, 64, 64); const glowTex = new THREE.CanvasTexture(gc);
  const addMat = sz => new THREE.PointsMaterial({ size: sz, map: glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: LG ? THREE.NormalBlending : THREE.AdditiveBlending, toneMapped: false });

  // pulso de impacto (sem anéis circulares visíveis saindo da marca)
  const shocks = [];
  function shock() {
    pulse = Math.max(pulse, 1);
  }

  // faíscas: pontos que saem do impacto, sobem em arco e somem
  const SP = 320, spPos = new Float32Array(SP * 3).fill(9999), spCol = new Float32Array(SP * 3), spBase = new Float32Array(SP * 3), spVel = new Float32Array(SP * 3), spLife = new Float32Array(SP);
  const spGeo = new THREE.BufferGeometry(); spGeo.setAttribute('position', new THREE.BufferAttribute(spPos, 3)); spGeo.setAttribute('color', new THREE.BufferAttribute(spCol, 3));
  const spMat = addMat(.2), sparks = new THREE.Points(spGeo, spMat); sparks.frustumCulled = false; scene.add(sparks); let spCur = 0;
  function burst(n, rad, ox = 0, oy = 0, oz = 0, colHex = null) {
    const customC = colHex ? hex(colHex) : null;
    for (let k = 0; k < n; k++) {
      const i = spCur++ % SP, d = new THREE.Vector3(Math.random() - .5, Math.random() - .5, Math.random() - .5).normalize(), c = customC || (Math.random() < .25 ? pur[Math.floor(Math.random() * pur.length)] : neuD[1 + Math.floor(Math.random() * 4)]);
      spPos[i * 3] = ox + d.x * rad; spPos[i * 3 + 1] = oy + d.y * rad; spPos[i * 3 + 2] = oz + d.z * rad;
      const v = 2 + Math.random() * 5; spVel[i * 3] = d.x * v; spVel[i * 3 + 1] = d.y * v + 1.5; spVel[i * 3 + 2] = d.z * v;
      spBase[i * 3] = c.r; spBase[i * 3 + 1] = c.g; spBase[i * 3 + 2] = c.b; spLife[i] = .6 + Math.random() * .6;
    }
  }

  // cometas de luz orbitando o anel, com rastro que apaga
  const CN = 4, TL = 26, cg = new THREE.Group(); scene.add(cg);
  const cometDef = [0, 1, 2, 3].map(i => ({ R: 2.7 + i * .22, inc: (i - 1.5) * .45, sp: (i % 2 ? -1 : 1) * (1.1 + i * .22), ph: i * 1.6, col: i === 1 ? pur[2] : neuD[3] }));
  const cPos = new Float32Array(CN * TL * 3), cCol = new Float32Array(CN * TL * 3), cGeo = new THREE.BufferGeometry();
  cGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3)); cGeo.setAttribute('color', new THREE.BufferAttribute(cCol, 3));
  const cMat = addMat(.26), comets = new THREE.Points(cGeo, cMat); comets.frustumCulled = false; cg.add(comets);
  let f1 = false, f2 = false, f3 = false;

  let W = 1, H = 1, zf = 12.5;
  function resize() {
    W = container.clientWidth || innerWidth; H = container.clientHeight || innerHeight;
    renderer.setSize(W, H, false); bloom.width = Math.ceil(W / 4); bloom.height = Math.ceil(H / 4);
    cam.aspect = W / H; zf = 12.5 * Math.min(2.2, Math.max(1, 1.35 / (W / H))); cam.updateProjectionMatrix();
  }
  resize(); const ro = new ResizeObserver(resize); ro.observe(container);

  const ray = new THREE.Raycaster(), ptrNdc = new THREE.Vector2(9, 9), ptrPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), ptrWorld = new THREE.Vector3(), ptrLocal = new THREE.Vector3();
  const invGrp = new THREE.Matrix4(), barDirTmp = new THREE.Vector3();
  let px = 0, py = 0, tx = 0, ty = 0, dragX = 0, dragY = 0, layerSpread = 0, tLayer = 0, hoverWave = 0, clickPush = 0;
  let drag = false, dragMode = 'orbit', moved = 0, lastX = 0, lastY = 0, ptrActive = false;
  let logoHov = 0, logoTwistX = 0, logoTwistY = 0, logoSpinVel = 0, logoCharge = 0;
  let hoveredCard = -1, hoveredLetter = -1, hoveredLogo = false, accentOverride = null, accentTimer = 0;
  const realT0 = performance.now();
  let t = 0, last = performance.now(), exitT0 = null, fast = false, raf = 0, done = false, on = false, pulse = 0, snapped = false, tagDone = false;

  const updateRay = (cx, cy) => {
    ptrNdc.set((cx / Math.max(1, W)) * 2 - 1, -(cy / Math.max(1, H)) * 2 + 1);
    ptrActive = true;
  };
  const pickTarget = () => {
    ray.setFromCamera(ptrNdc, cam);
    if (lettersG.visible) {
      const lHits = ray.intersectObjects(lettersG.children, false);
      if (lHits.length) return { type: 'letter', idx: lHits[0].object.userData.letterIdx, pt: lHits[0].point };
    }
    if (logo.visible) {
      const loHits = ray.intersectObjects([logoSq, bT, bK], false);
      if (loHits.length) return { type: 'logo', pt: loHits[0].point };
    }
    if (cardsG.visible) {
      const cHits = ray.intersectObjects(cardsG.children, true);
      if (cHits.length) return { type: 'card', idx: cHits[0].object.userData.cardIdx, pt: cHits[0].point };
    }
    ray.ray.intersectPlane(ptrPlane, ptrWorld);
    return { type: 'space', pt: ptrWorld.clone() };
  };

  const onPM = e => {
    const nx = e.clientX / Math.max(1, W) - .5, ny = e.clientY / Math.max(1, H) - .5;
    hoverWave = Math.min(1.5, hoverWave + Math.hypot(nx - tx, ny - ty) * 2.6);
    tx = nx; ty = ny;
    updateRay(e.clientX, e.clientY);
    if (drag) {
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      moved += Math.hypot(dx, dy);
      if (dragMode === 'logo') {
        logoTwistY += dx * .014; logoTwistX = clamp(logoTwistX + dy * .014, -1.4, 1.4);
        logoCharge = clamp(logoCharge + Math.hypot(dx, dy) * .005, 0, 1.3);
      } else {
        dragX += dx * .0065; dragY = clamp(dragY + dy * .0065, -1.2, 1.2);
      }
      lastX = e.clientX; lastY = e.clientY;
    }
  };
  const onPD = e => {
    if (e.target === skipEl) return;
    updateRay(e.clientX, e.clientY);
    const hit = pickTarget();
    drag = true; moved = 0; lastX = e.clientX; lastY = e.clientY;
    dragMode = hit.type === 'logo' ? 'logo' : 'orbit';
    root.style.cursor = 'grabbing';
  };
  const onPU = e => {
    if (!drag) return;
    const wasLogoDrag = dragMode === 'logo' && moved >= 8;
    drag = false; dragMode = 'orbit';
    if (wasLogoDrag) {
      logoSpinVel += logoTwistY * 3.5;
      shock(opt.amber, logo.position.x, logo.position.y, 0);
      burst(100, 1.8, logo.position.x, logo.position.y, 0);
      pulse = 1.4; clickPush = 1.1; logoCharge = 0;
    } else if (moved < 8) {
      updateRay(e.clientX, e.clientY);
      const hit = pickTarget();
      if (hit.type === 'card' && hit.idx >= 0) {
        const c = cards[hit.idx];
        c.spinVel += 14; c.kick = 1.25;
        accentOverride = c.col; accentTimer = 1.2;
        shock(c.col, c.g.position.x, c.g.position.y, c.g.position.z);
        burst(55, .9, c.g.position.x, c.g.position.y, c.g.position.z, c.col);
      } else if (hit.type === 'letter' && hit.idx >= 0) {
        const l = letters[hit.idx];
        l.spinVel += 15;
        shock(opt.violet, l.g.position.x, l.g.position.y, l.g.position.z);
        burst(40, .5, l.g.position.x, l.g.position.y, l.g.position.z);
      } else if (hit.type === 'logo') {
        logoSpinVel += 11; clickPush = 1.2;
        shock(opt.violet, logo.position.x, logo.position.y, 0);
        burst(95, 1.4, logo.position.x, logo.position.y, 0);
      } else {
        clickPush = 1.05;
        shock(opt.violet, hit.pt.x, hit.pt.y, 0);
        burst(75, .7, hit.pt.x, hit.pt.y, 0);
      }
    }
    root.style.cursor = (hoveredCard >= 0 || hoveredLogo || hoveredLetter >= 0) ? 'pointer' : 'grab';
  };
  const onDbl = e => {
    if (e.target === skipEl) return;
    updateRay(e.clientX, e.clientY);
    ray.ray.intersectPlane(ptrPlane, ptrWorld);
    clickPush = 1.5; pulse = 1.5;
    shock(opt.violet, ptrWorld.x, ptrWorld.y, 0);
    shock(opt.amber, ptrWorld.x * .4, ptrWorld.y * .4, .5);
    burst(130, 1.6, ptrWorld.x, ptrWorld.y, 0);
  };
  const onWheel = e => {
    e.preventDefault();
    tLayer = clamp(tLayer + e.deltaY * .004, -2.5, 2.5);
    dragX += (e.deltaX || 0) * .004;
    hoverWave = Math.min(1.5, hoverWave + .28);
  };
  addEventListener('pointermove', onPM);
  root.addEventListener('pointerdown', onPD);
  addEventListener('pointerup', onPU);
  root.addEventListener('dblclick', onDbl);
  root.addEventListener('wheel', onWheel, { passive: false });

  const skip = () => { if (exitT0 === null) { fast = t < 3.2; exitT0 = t; } };
  skipEl.addEventListener('click', e => { e.stopPropagation(); skip(); });
  const onKey = e => { if (['Escape', 'Enter', ' '].includes(e.key)) skip(); }; addEventListener('keydown', onKey);
  const CH = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%/';
  const scramble = (txt, k) => [...txt].map((c, i) => c === ' ' ? ' ' : (i / txt.length < k ? c : CH[Math.floor(Math.random() * CH.length)])).join('');

  function safe(n) { try { frame(n); } catch (e) { console.error('VoxIntro:', e); dispose(); opt.onFinish(); } }
  function frame(now) {
    if (done) return;
    const frameNow = typeof now === 'number' ? now : performance.now();
    const dt = Math.min(.1, Math.max(.001, (frameNow - last) / 1000));
    if (frameNow - realT0 > (opt.duration + 4.5) * 1000) { dispose(); opt.onFinish(); return; }
    last = frameNow;
    t += (reduce ? dt * 4 : dt) * opt.speed;
    pulse = Math.max(0, pulse - dt * 1.8); hoverWave = Math.max(0, hoverWave - dt * 1.6); clickPush = Math.max(0, clickPush - dt * 2.4);
    accentTimer = Math.max(0, accentTimer - dt);
    px = lerp(px, tx, .12); py = lerp(py, ty, .12); layerSpread = lerp(layerSpread, tLayer, .12);
    if (!drag) {
      dragX = lerp(dragX, 0, .035); dragY = lerp(dragY, 0, .04); tLayer = lerp(tLayer, 0, .02);
      logoTwistX = lerp(logoTwistX, 0, .09); logoTwistY = lerp(logoTwistY, 0, .09); logoCharge = lerp(logoCharge, 0, .1);
    }
    logoSpinVel *= Math.pow(.04, dt); logoTwistY += logoSpinVel * dt;
    if (exitT0 === null && ((t >= opt.duration && !drag) || t >= opt.duration + 3)) exitT0 = t;
    const xEnd = exitT0 === null ? 0 : clamp((t - exitT0) / (fast ? .58 : 3.55));
    const x = exitT0 === null ? 0 : clamp((t - exitT0) / (fast ? .35 : 1.65)), xe = io(x);
    const xw = exitT0 === null ? 0 : clamp((t - exitT0 - (fast ? .35 : 2.75)) / (fast ? .22 : .80)), xwe = io(xw);

    // hover raycast contínuo para responder individualmente a blocos, logo e letras
    hoveredCard = -1; hoveredLetter = -1; hoveredLogo = false;
    if (ptrActive) {
      ray.setFromCamera(ptrNdc, cam);
      ray.ray.intersectPlane(ptrPlane, ptrWorld);
      if (lettersG.visible) {
        const lh = ray.intersectObjects(lettersG.children, false);
        if (lh.length) hoveredLetter = lh[0].object.userData.letterIdx;
      }
      if (hoveredLetter < 0 && logo.visible && ray.intersectObjects([logoSq, bT, bK], false).length) hoveredLogo = true;
      else if (hoveredLetter < 0 && cardsG.visible) {
        const ch = ray.intersectObjects(cardsG.children, true);
        if (ch.length) hoveredCard = ch[0].object.userData.cardIdx;
      }
      if (!drag) root.style.cursor = (hoveredCard >= 0 || hoveredLogo || hoveredLetter >= 0) ? 'pointer' : 'grab';
    }

    // tema: preto-azulado -> brilho violeta -> brasa âmbar (como o vídeo muda de clima ao rolar)
    const th = clamp((t - 3.4) / 2.6);
    const c1 = mixc(mixc(opt.ink, '#1a1244', th), '#4a1f0a', xe), c2 = mixc(mixc('#10121c', opt.violet, th * .35), opt.amber, xe * .5);
    root.style.background = LG ? `radial-gradient(55% 45% at 15% 18%, ${opt.violet}${al(.09 + pulse * .04)} 0%, transparent 70%), radial-gradient(55% 45% at 88% 85%, ${opt.amber}${al(.06 + pulse * .04)} 0%, transparent 70%), radial-gradient(110% 85% at 62% 55%, #f4f4f8 0%, #e4e4ee 62%, #cfcfe0 100%)` : `radial-gradient(55% 45% at 15% 18%, ${opt.violet}${al(.13 + pulse * .06)} 0%, transparent 70%), radial-gradient(55% 45% at 88% 85%, ${opt.amber}${al(.08 + pulse * .05)} 0%, transparent 70%), radial-gradient(110% 85% at 62% 55%, ${c2} 0%, ${c1} 62%, #020205 100%)`;

    // câmera (distância original preservada com órbita ao arrastar)
    cam.position.set(Math.sin(t * .4) * .9 * (1 - xe) + px * 2.4 + Math.sin(dragX) * 2.6, Math.sin(t * .27) * .5 * (1 - xe) - py * 1.6 - dragY * 1.8, zf + (1 - io(clamp(t / 1.2))) * 2.4 - clamp(t / 6) * 1.4 - xe * 1.0);
    cam.lookAt(px * .35, -py * .25, 0);
    grp.position.y = logo.position.y = xe * 9;

    // logo: nasce embaixo e pode ser agarrada/torcida para carregar energia
    logoHov = lerp(logoHov, hoveredLogo ? 1 : 0, .18);
    const lp = clamp((t - .15) / 1.0), ls = Math.max(.001, back(lp, 2.2));
    logo.scale.setScalar(Math.max(.001, ls * (1 + pulse * .07 + clickPush * .12 + logoHov * .12 + logoCharge * .1) * (1 - xe))); logo.position.y += lerp(-4, 0, io(lp)); logo.visible = xe < .99;
    logo.rotation.y = (1 - outC(clamp((t - .15) / 1.6))) * 4 + Math.sin(t * .8) * .18 + px * .65 + dragX * .6 + logoTwistY; logo.rotation.x = py * .45 + dragY * .4 + logoTwistX + Math.sin(t * .6) * .06;
    wm.emissiveIntensity = logoHov * .35 + logoCharge * .6;
    const gp = outC(clamp((t - 1.3) / 1.2));
    gyros.forEach((g, i) => { g.scale.setScalar(Math.max(.001, gp)); g.rotation.set(t * (.5 + i * .25) * (i % 2 ? -1 : 1) + i * 1.2, t * (.7 - i * .15) + i, i * .8 + t * .2); g.material.emissiveIntensity = .5 + pulse * 2; });
    cL.position.set(ptrActive ? ptrWorld.x * .65 : px * 4, ptrActive ? ptrWorld.y * .65 : -py * 3, 3.8);
    cL.intensity = (LG ? .3 + pulse * 1.5 + logoCharge * 1.4 : .45 + pulse * 2.6 + logoCharge * 1.8) * (1 - clamp(x * 1.5) * .3);
    cL.color.set(accentTimer > 0 && accentOverride ? accentOverride : mixc(opt.violet, opt.amber, clamp((t - 2) / 3)));
    vL.position.x = -6 + Math.sin(t * .7) * 2 + px * 2; aL.position.y = -2 + Math.cos(t * .6) * 2 - py * 2;

    // blocos individuais: saltam no hover e giram 360° ao clicar
    const hf = Math.tan(17.5 * Math.PI / 180), cf = 1 - clamp(x * 1.35); cardsG.position.y = xe * 9; cardsG.visible = cf > .005;
    cards.forEach((c, i) => {
      c.hov = lerp(c.hov, hoveredCard === i ? 1 : 0, .18);
      c.kick = Math.max(0, c.kick - dt * 2.2);
      c.spinVel *= Math.pow(.04, dt); c.spin += c.spinVel * dt;
      const hh = hf * (zf - c.z), k = Math.max(.001, back(clamp((t - 1.6 - i * .12) / .8), 1.7));
      const spreadScale = 1 + layerSpread * .09 + clickPush * .13;
      const cx0 = c.u * hh * cam.aspect * spreadScale + Math.sin(t * .5 + c.ph) * .14 + px * (.7 + c.s * .35);
      const cy0 = c.v * hh * spreadScale + Math.sin(t * .7 + c.ph) * .18 - py * (.55 + c.s * .25);
      const cz0 = c.z + layerSpread * (.85 - i * .12) + c.hov * 1.5 + c.kick * .9;
      c.g.position.set(cx0, cy0, cz0);
      c.g.scale.setScalar(Math.max(.001, k * (c.s * 1.3 / 2) * (1 + pulse * .08 + clickPush * .1 + c.hov * .28 + c.kick * .2) * cf));
      c.g.rotation.set(
        Math.sin(t * .45 + c.ph * 1.3) * .2 + (py * .45 + dragY * .35) * (1 - c.hov * .6) + c.kick * .35,
        Math.sin(t * .6 + c.ph) * .55 * (1 - c.hov) + px * .65 + dragX * .45 + c.spin,
        c.rz * .5 * (1 - c.hov)
      );
    });

    // letras 3D "Vox Studio": onda em dominó ao passar o mouse e giro ao clicar
    const visW = 2 * hf * (cam.position.z - 2.0) * cam.aspect, wordFit = Math.min(1.08, (visW * .84) / totalWordW);
    lettersG.visible = x > .005;
    if (lettersG.visible) {
      letters.forEach((c, i) => {
        c.spinVel *= Math.pow(.05, dt); c.spin += c.spinVel * dt;
        const host = i < 2 ? null : cards[(i - 2) % cards.length];
        const hx = host ? host.g.position.x : (i === 0 ? -.28 : .28);
        const hy = (host ? host.g.position.y : 0) + xe * 2.5;
        const hz = host ? host.g.position.z : 0;
        const ee = io(clamp((x - i * .05) / .60)), es = Math.max(.001, back(clamp((x - i * .045) / .52), 1.35));
        const txL = c.tx * wordFit;
        const prox = ptrActive && ee > .4 ? clamp(1 - Math.hypot(ptrWorld.x - txL, ptrWorld.y) / 2.2) : 0;
        c.hov = lerp(c.hov, Math.max(hoveredLetter === i ? 1 : 0, prox), .2);
        const ty = Math.sin(t * 2.2 + i * .35) * .035 * ee + c.hov * .38 + xwe * (4.5 + (i % 3) * .8);
        const tz = 2.0 + c.hov * .85 - xwe * 1.5;
        c.g.position.set(lerp(hx, txL, ee), lerp(hy, ty, ee), lerp(hz, tz, ee));
        c.g.scale.setScalar(Math.max(.001, wordFit * es * (1 + c.hov * .18) * (1 - xwe * .95)));
        const rx = host ? host.g.rotation.x : logo.rotation.x, ry = (host ? host.g.rotation.y : logo.rotation.y) + 1.4;
        c.g.rotation.set(lerp(rx, py * .3 + dragY * .2 - c.hov * .25 + xwe * .25, ee), lerp(ry, px * .4 + dragX * .3 + c.spin, ee), lerp(c.rz, 0, ee));
      });
    }

    // enxame: leve resposta magnética pelo ponteiro sem deformar em excesso
    const toRing = io(clamp((t - 3.0) / 1.4));
    if (t > 2.0 && !snapped) { snapped = true; pulse = 1; }
    grp.visible = cf > .005;
    grp.rotation.set(-.5 * toRing + py * .38 + dragY * .45 - layerSpread * .08, Math.sin(t * .5) * .3 + px * .5 + dragX * .65 + layerSpread * .14 + t * .15 * (1 - toRing), .25 * toRing + px * .12);
    grp.updateMatrixWorld(); invGrp.copy(grp.matrixWorld).invert(); ptrLocal.copy(ptrWorld).applyMatrix4(invGrp);
    for (let i = 0; i < N; i++) {
      const b = bars[i], p1 = clamp((t - .55 - b.d) / 1.3), e1 = back(p1, 1.3), p2 = io(clamp((t - 3.0 - b.d2) / 1.1));
      const baseL = lerp(b.Ls, b.Lr, p2) * (1 + (pulse + clickPush * .18) * .35 + (p2 > 0 ? .3 * Math.sin(t * b.sp + b.ph) : 0)) * (1 - clamp(x * 2));
      const Ps = V.copy(b.dir).multiplyScalar(1.95 + b.Ls / 2 + clickPush * .18 + layerSpread * .1).clone();
      const Pr = pt.set(Math.cos(b.a) * (1.8 + baseL / 2 + clickPush * .18 + layerSpread * .12), Math.sin(b.a) * (1.8 + baseL / 2 + clickPush * .18 + layerSpread * .12), b.z).clone();
      const from = pt2.copy(b.sd).applyAxisAngle(UP, (1 - outC(p1)) * 1.6);
      V.lerpVectors(from, Ps, e1).lerp(Pr, p2);
      let magBoost = 0;
      if (ptrActive && p1 > .2) {
        barDirTmp.subVectors(V, ptrLocal); barDirTmp.z *= .35;
        const dist = barDirTmp.length();
        if (dist < 1.85) {
          magBoost = (1 - dist / 1.85);
          V.addScaledVector(barDirTmp.normalize(), magBoost * (.22 + Math.min(.16, hoverWave * .1)));
        }
      }
      const L = baseL * (1 + magBoost * .24);
      Q.copy(b.q0).slerp(b.qs, outC(clamp(p1 * 1.1))); Q.slerp(b.qr, p2);
      M.compose(V, Q, S.set(b.w * (.4 + .6 * clamp(p1 * 2)) * (1 + magBoost * .1), Math.max(.001, L * clamp(p1 * 3)), .2)); mesh.setMatrixAt(i, M);
      const w = clamp((t - 2.2 - (b.dir.y * .5 + .5) * 1.0) / .5); C.copy(dark).lerp(b.to, w);
      if (magBoost > .08) C.lerp(origPal[0], magBoost * .15);
      mesh.setColorAt(i, C);
    }
    mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;

    // fita de onda sonora 3D: reação sutil como equalizador sob o ponteiro
    const reveal = outC(clamp((t - 3.3) / 1.2)), glow = clamp((t - 4.0) / 1.2), flat = xe, sf = 1 - clamp(x * 1.6);
    strip.visible = sf > .005; stripGlow.visible = !LG && sf > .005;
    strip.position.y = stripGlow.position.y = -xe * 4;
    const halfH = Math.tan(17.5 * Math.PI / 180) * (zf + 1.4); rw = halfH * cam.aspect * 1.25; rh = halfH * .5; rb = 0; rang = Math.atan2(2 * rh, 2 * rw);
    for (let i = 0; i < MT; i++) {
      const s = i / (MT - 1); ribbonPt(s, t, flat, pt);
      pt.z -= layerSpread * .18;
      const eq = ptrActive ? Math.exp(-Math.pow((pt.x - ptrWorld.x) / 1.35, 2)) : 0;
      const h = (.15 + (.5 + .5 * Math.sin(s * 12 - t * 5 + Math.sin(t * 1.3) * 2)) * (.4 + 2.2 * Math.sin(Math.PI * s)) * (1 + pulse * .6)) + eq * (.38 + Math.min(.22, hoverWave * .16));
      const sy = Math.max(.001, (1 - s <= reveal ? h * (1 - flat * .8) : 0) * sf);
      const tw = .17 * (.75 + .5 * ((i * 7) % 5) / 4) * (1 + eq * .1) * sf;
      M.compose(pt, Q.identity(), S.set(Math.max(.001, tw), sy / 1.24, Math.max(.001, tw))); strip.setMatrixAt(i, M);
      M.compose(pt, Q, S.set(Math.max(.001, tw / .13 * 2.2), sy * 1.05, Math.max(.001, tw / .13 * 2.2))); stripGlow.setMatrixAt(i, M);
      C.copy(origDark).lerp(i % 3 ? origPal[0] : origPal[1], clamp(.25 + .75 * glow * (.75 + .25 * Math.sin(i * .5 - t * 3)))).lerp(origPal[2], pulse * .15 + eq * .12).multiplyScalar(1 + glow * .15 + eq * .08); strip.setColorAt(i, C); stripGlow.setColorAt(i, C);
    }
    strip.instanceMatrix.needsUpdate = strip.instanceColor.needsUpdate = true; stripGlow.instanceMatrix.needsUpdate = stripGlow.instanceColor.needsUpdate = true;

    // gatilhos dos impactos: ondas de choque + faíscas
    if (t > 1.1 && !f1) { f1 = true; shock(opt.violet); burst(60, .8); }
    if (t > 2.0 && !f2) { f2 = true; shock(opt.amber); burst(90, 2.2); }
    if (t > 3.0 && !f3) { f3 = true; shock('#e8f0ff'); burst(80, 3.2); }
    const oy = xe * 9, fade = 1 - clamp(x * 2);
    for (let i = 0; i < SP; i++) {
      if (spLife[i] <= 0) { spPos[i * 3] = 9999; continue; }
      spLife[i] -= dt; spVel[i * 3 + 1] -= 4 * dt;
      spPos[i * 3] += spVel[i * 3] * dt; spPos[i * 3 + 1] += spVel[i * 3 + 1] * dt; spPos[i * 3 + 2] += spVel[i * 3 + 2] * dt;
      const f = clamp(spLife[i] * 1.6) * fade; spCol[i * 3] = fcol(spBase[i * 3], f); spCol[i * 3 + 1] = fcol(spBase[i * 3 + 1], f); spCol[i * 3 + 2] = fcol(spBase[i * 3 + 2], f);
    }
    spGeo.attributes.position.needsUpdate = spGeo.attributes.color.needsUpdate = true; sparks.position.y = oy; sparks.visible = fade > .01;
    const cv2 = clamp((t - 3.4) / .8) * fade; cg.rotation.copy(grp.rotation); cg.position.y = oy; cg.visible = fade > .01;
    cometDef.forEach((c, ci) => {
      for (let j = 0; j < TL; j++) {
        const a = c.ph + (t - j * .028) * c.sp * (1 + Math.abs(layerSpread) * .6), o = (ci * TL + j) * 3, k = Math.pow(1 - j / TL, 2) * cv2 * (j === 0 ? 1.6 : 1);
        cPos[o] = Math.cos(a) * (c.R + layerSpread * .22); cPos[o + 1] = Math.sin(a) * (c.R + layerSpread * .22) * Math.cos(c.inc); cPos[o + 2] = Math.sin(a) * (c.R + layerSpread * .22) * Math.sin(c.inc) + Math.sin(c.inc) * 1.4;
        cCol[o] = fcol(c.col.r, k); cCol[o + 1] = fcol(c.col.g, k); cCol[o + 2] = fcol(c.col.b, k);
      }
    });
    cGeo.attributes.position.needsUpdate = cGeo.attributes.color.needsUpdate = true;

    // texto: tagline decodifica, contador chega a 100%
    if (t > 2.4 && !on) { on = true; root.classList.add('on'); }
    const tk = clamp((t - 2.5) / 1.1); if (t > 2.4 && !tagDone) { tagEl.textContent = scramble(opt.tagline, tk); if (tk >= 1) tagDone = true; }
    const pc = Math.round(100 * io(clamp((t - .2) / (opt.duration - .8)))); pctEl.firstChild.nodeValue = pc + '%';
    const sh = (t < 3.7 && t > 2.4 ? 1 : 0) * (Math.sin(t * 40) > 0 ? 3 : -3);
    [tagEl, pctEl].forEach(e => { e.style.opacity = (1 - clamp(x * 2)) * (e === tagEl ? clamp((t - 2.4) * 2) : clamp((t - .6) * 2)); e.style.transform = `translateX(${sh}px) translateY(${-xe * 30}vh)`; });
    if (x > 0) root.querySelectorAll('.vi-c,.vi-skip').forEach(e => { e.style.transition = 'none'; e.style.opacity = 1 - clamp(x * 2); });
    renderer.domElement.style.filter = xw > 0 ? `blur(${(xwe * 8).toFixed(1)}px)` : '';
    renderer.domElement.style.opacity = 1 - xwe;
    if (!LG) bloom.style.opacity = .3 * (1 - x);
    root.style.opacity = fast ? 1 - clamp((xw - .2) / .8) : 1 - clamp((xw - .35) / .65);

    renderer.render(scene, cam);
    firstFrameDrawn = true;
    if (!LG && bx && !weak) { bx.clearRect(0, 0, bloom.width, bloom.height); bx.drawImage(renderer.domElement, 0, 0, bloom.width, bloom.height); }
    if (opt.onFrame) opt.onFrame(renderer.domElement, { LG, pulse, c1, c2, opacity: +root.style.opacity });
    if (xEnd >= 1) { dispose(); opt.onFinish(); return; }
    raf = requestAnimationFrame(safe);
  }
  let firstFrameDrawn = false;
  const resetDrag = () => { drag = false; dragMode = 'orbit'; root.style.cursor = (hoveredCard >= 0 || hoveredLogo || hoveredLetter >= 0) ? 'pointer' : 'grab'; };
  const onCtxLost = e => { e.preventDefault(); dispose(); opt.onFinish(); };
  addEventListener('pointercancel', resetDrag);
  addEventListener('blur', resetDrag);
  renderer.domElement.addEventListener('webglcontextlost', onCtxLost);
  const startWatchdog = setTimeout(() => { if (!done && !firstFrameDrawn) { dispose(); opt.onFinish(); } }, 3500);
  const maxWatchdog = setTimeout(() => { if (!done) { dispose(); opt.onFinish(); } }, (opt.duration + 5) * 1000);
  function dispose() {
    if (done) return; done = true; cancelAnimationFrame(raf); clearTimeout(startWatchdog); clearTimeout(maxWatchdog);
    removeEventListener('pointercancel', resetDrag); removeEventListener('blur', resetDrag);
    renderer.domElement.removeEventListener('webglcontextlost', onCtxLost); ro.disconnect(); removeEventListener('pointermove', onPM); removeEventListener('pointerup', onPU); removeEventListener('keydown', onKey);
    root.removeEventListener('pointerdown', onPD); root.removeEventListener('dblclick', onDbl); root.removeEventListener('wheel', onWheel);
    scene.traverse(n => { if (n.geometry) n.geometry.dispose(); }); [lm, wm, sm, ...cardMats, ...letterMats, strip.material, stripGlow.material, ...gyros.map(g => g.material), halo.material, spMat, cMat, ...shocks.map(q => q.m.material)].forEach(m => m.dispose()); glowTex.dispose(); cardTex.forEach(q => q.dispose());
    env.dispose(); pm.dispose(); renderer.dispose(); root.remove();
  }
  raf = requestAnimationFrame(safe);
  return { skip, dispose };
}
