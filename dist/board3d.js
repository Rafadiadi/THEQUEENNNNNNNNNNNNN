import * as THREE from './vendor/three.min.js';

const TILE = { light: '#e9dfc6', dark: '#3d7770', frame: '#17363a', label: '#a9c4bd', inlay: '#f2b84b' };
const WOOD = { w: 0xe7c48a, b: 0x17141f };
const ACCENT = 0xf2b84b;
const BRILLIANT = 0x5fdcf0;
const SUN = 2.5, ROOM = 0.55;
const PITCH = 1.06;
const BOARD = 9.8;
const ease = t => 1 - (1 - t) ** 3;
const easeInOut = t => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function parsePlacement(fen) {
  const placement = new Map();
  fen.split(' ')[0].split('/').forEach((row, index) => {
    let file = 0;
    for (const char of row) {
      if (/\d/.test(char)) { file += Number(char); continue; }
      const color = char === char.toUpperCase() ? 'w' : 'b';
      placement.set(String.fromCharCode(97 + file) + (8 - index), color + char.toLowerCase());
      file++;
    }
  });
  return placement;
}

// Pairs the pieces already on the board with the next position, so each one can
// travel to its new square instead of being rebuilt.
export function matchPieces(before, after, last) {
  const moves = [], added = [], free = new Map(before);
  const open = [];
  for (const [square, code] of after) {
    if (free.get(square) === code) free.delete(square);
    else open.push([square, code]);
  }
  open.sort((a, b) => Number(b[0] === last?.to) - Number(a[0] === last?.to));
  for (const [square, code] of open) {
    let from = square === last?.to && free.get(last.from) === code ? last.from : null;
    if (!from) {
      let nearest = Infinity;
      for (const [candidate, other] of free) {
        if (other !== code) continue;
        const distance = Math.hypot(candidate.charCodeAt(0) - square.charCodeAt(0), candidate[1] - square[1]);
        if (distance < nearest) { nearest = distance; from = candidate; }
      }
    }
    if (from) { free.delete(from); moves.push([from, square]); } else added.push([square, code]);
  }
  return { moves, added, removed: [...free.keys()] };
}

const place = square => [square.charCodeAt(0) - 97 - 3.5, 4.5 - Number(square[1])];

function paintBoard(canvas, name) {
  const size = canvas.width, unit = size / BOARD, edge = (BOARD - 8) / 2 * unit;
  const c = canvas.getContext('2d');
  c.fillStyle = TILE.frame; c.fillRect(0, 0, size, size);
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const x = edge + col * unit, y = edge + row * unit;
    c.fillStyle = (row + col) % 2 ? TILE.dark : TILE.light;
    c.fillRect(x, y, unit + 1, unit + 1);
    // Fine lengthwise streaks keep large tiles from looking like plastic.
    c.save(); c.beginPath(); c.rect(x, y, unit, unit); c.clip();
    for (let i = 0; i < 26; i++) {
      c.strokeStyle = i % 2 ? 'rgba(255,255,255,.035)' : 'rgba(10,30,30,.045)';
      c.lineWidth = 1 + (i * 7 + row * 3 + col) % 5;
      const offset = ((i * 53 + row * 31 + col * 17) % 100) / 100 * unit;
      c.beginPath(); c.moveTo(x, y + offset); c.bezierCurveTo(x + unit * 0.3, y + offset + 6, x + unit * 0.7, y + offset - 6, x + unit, y + offset + 2); c.stroke();
    }
    c.restore();
  }
  c.strokeStyle = TILE.inlay; c.lineWidth = unit * 0.028;
  c.strokeRect(edge - unit * 0.47, edge - unit * 0.47, unit * 8.94, unit * 8.94);
  c.strokeRect(edge - unit * 0.03, edge - unit * 0.03, unit * 8.06, unit * 8.06);
  c.fillStyle = TILE.label; c.font = `600 ${unit * 0.29}px "Atkinson Hyperlegible Next", sans-serif`;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const turn of [0, Math.PI]) {
    c.save(); c.translate(size / 2, size / 2); c.rotate(turn); c.translate(-size / 2, -size / 2);
    for (let i = 0; i < 8; i++) {
      c.fillText(String.fromCharCode(turn ? 104 - i : 97 + i), edge + (i + 0.5) * unit, size - edge + unit * 0.27);
      c.fillText(String(turn ? i + 1 : 8 - i), edge - unit * 0.27, edge + (i + 0.5) * unit);
    }
    // Nameplate along the edge, engraved for both sides of the table.
    c.save(); c.fillStyle = TILE.inlay; c.font = `700 ${unit * 0.27}px "Bricolage Grotesque", sans-serif`;
    const y = size - unit * 0.23, middle = size / 2;
    c.fillText(name, middle, y);
    const gem = unit * 0.1, half = c.measureText(name).width / 2 + unit * 0.35;
    for (const x of [middle - half, middle + half]) { c.beginPath(); c.moveTo(x, y - gem * 1.3); c.lineTo(x + gem, y); c.lineTo(x, y + gem * 1.3); c.lineTo(x - gem, y); c.fill(); }
    c.restore();
    c.restore();
  }
}

function boardTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2048;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function pieceGeometries() {
  const lathe = points => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 40);
  const arc = (radius, center, from, to, steps = 12) => Array.from({ length: steps + 1 }, (_, i) => {
    const angle = from + (to - from) * i / steps;
    return [Math.max(0, Math.cos(angle) * radius), center + Math.sin(angle) * radius];
  });
  const foot = s => [[0, 0], [0.37 * s, 0], [0.385 * s, 0.03], [0.385 * s, 0.09], [0.36 * s, 0.13], [0.31 * s, 0.15], [0.315 * s, 0.19], [0.29 * s, 0.23]];
  const stem = (r0, y0, r1, y1, steps = 10) => Array.from({ length: steps }, (_, i) => {
    const t = (i + 1) / steps;
    return [r1 + (r0 - r1) * (1 - t) ** 2.4, y0 + (y1 - y0) * t];
  });
  const collar = (r, y) => [[r * 0.8, y], [r, y + 0.025], [r, y + 0.05], [r * 0.7, y + 0.085]];
  const at = (geometry, x, y, z) => geometry.translate(x, y, z);

  const pawn = [lathe([...foot(0.84), ...stem(0.24, 0.23, 0.115, 0.53), ...collar(0.21, 0.54), ...arc(0.185, 0.77, -0.9, Math.PI / 2)])];

  const rook = [lathe([...foot(0.96), ...stem(0.28, 0.23, 0.2, 0.68), ...collar(0.27, 0.69), [0.24, 0.79], [0.285, 0.84], [0.29, 0.94], [0.2, 0.94], [0.2, 0.88], [0, 0.88]])];
  for (let i = 0; i < 6; i++) {
    const shape = new THREE.Shape(), a = i * Math.PI / 3 + 0.14, b = (i + 1) * Math.PI / 3 - 0.14;
    shape.absarc(0, 0, 0.29, a, b, false); shape.absarc(0, 0, 0.2, b, a, true);
    const tooth = new THREE.ExtrudeGeometry(shape, { depth: 0.14, bevelEnabled: false, curveSegments: 8 });
    rook.push(at(tooth.rotateX(-Math.PI / 2), 0, 0.935, 0));
  }

  const bishop = [
    lathe([...foot(0.92), ...stem(0.27, 0.23, 0.115, 0.78), ...collar(0.225, 0.79), [0.13, 0.9], [0.19, 0.97], [0.21, 1.05], [0.195, 1.14], [0.15, 1.23], [0.085, 1.31], [0.05, 1.335], ...arc(0.06, 1.38, -0.8, Math.PI / 2, 8)]),
    at(new THREE.BoxGeometry(0.03, 0.2, 0.26).rotateZ(-0.6), 0.085, 1.16, 0),
  ];

  const queen = [lathe([...foot(1), ...stem(0.29, 0.23, 0.125, 0.98), ...collar(0.25, 0.99), [0.15, 1.1], [0.17, 1.2], [0.255, 1.41], [0.235, 1.43], [0.19, 1.39], [0.12, 1.46], [0.06, 1.5], ...arc(0.065, 1.55, -0.9, Math.PI / 2, 8)])];
  for (let i = 0; i < 9; i++) queen.push(at(new THREE.SphereGeometry(0.042, 12, 10), Math.cos(i * Math.PI * 2 / 9) * 0.24, 1.435, Math.sin(i * Math.PI * 2 / 9) * 0.24));

  const cross = new THREE.Shape();
  [[-0.03, 0], [-0.045, 0.08], [-0.12, 0.07], [-0.12, 0.16], [-0.045, 0.15], [-0.055, 0.25], [0.055, 0.25], [0.045, 0.15], [0.12, 0.16], [0.12, 0.07], [0.045, 0.08], [0.03, 0]].forEach(([x, y], i) => cross[i ? 'lineTo' : 'moveTo'](x, y));
  const king = [
    lathe([...foot(1.03), ...stem(0.3, 0.23, 0.14, 1.06), ...collar(0.265, 1.07), [0.165, 1.18], [0.18, 1.28], [0.24, 1.47], [0.235, 1.5], [0.17, 1.55], [0.07, 1.59], [0, 1.6]]),
    at(new THREE.ExtrudeGeometry(cross, { depth: 0.05, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2 }), 0, 1.58, -0.025),
  ];

  const horse = new THREE.Shape();
  horse.moveTo(0.25, 0);
  horse.bezierCurveTo(0.31, 0.2, 0.27, 0.34, 0.15, 0.47);
  horse.bezierCurveTo(0.11, 0.52, 0.12, 0.57, 0.17, 0.57);
  horse.bezierCurveTo(0.24, 0.56, 0.27, 0.5, 0.34, 0.47);
  horse.bezierCurveTo(0.41, 0.45, 0.46, 0.51, 0.44, 0.58);
  horse.bezierCurveTo(0.42, 0.68, 0.32, 0.78, 0.26, 0.87);
  horse.bezierCurveTo(0.22, 0.93, 0.16, 0.96, 0.13, 0.97);
  horse.lineTo(0.09, 1.09);
  horse.lineTo(0.02, 0.98);
  horse.bezierCurveTo(-0.17, 0.95, -0.29, 0.74, -0.29, 0.48);
  horse.bezierCurveTo(-0.29, 0.28, -0.2, 0.15, -0.25, 0);
  horse.closePath();
  const head = new THREE.ExtrudeGeometry(horse, { depth: 0.18, bevelEnabled: true, bevelSize: 0.035, bevelThickness: 0.07, bevelSegments: 5, curveSegments: 14 });
  head.translate(0, 0, -0.09);
  const p = head.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    p.setZ(i, p.getZ(i) * (1.25 - 0.45 * clamp(y / 1.05, 0, 1) - 0.35 * clamp((x - 0.12) / 0.32, 0, 1)));
  }
  head.computeVertexNormals();
  const knight = [lathe([...foot(0.96), [0.27, 0.25], [0, 0.25]]), at(head, 0, 0.23, 0)];
  for (const side of [-1, 1]) knight.push(at(new THREE.SphereGeometry(0.027, 10, 8), 0.19, 0.98, side * 0.115));

  return { p: pawn, r: rook, n: knight, b: bishop, q: queen, k: king };
}

export function createBoard3d(container, { reducedMotion = false, onPress, onPick } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  const canvas = renderer.domElement;
  canvas.className = 'board-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  container.append(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);

  // A small softbox room supplies the reflections on the polished wood.
  const room = new THREE.Scene();
  room.add(new THREE.Mesh(new THREE.SphereGeometry(12, 24, 16), new THREE.MeshBasicMaterial({ color: 0x24393b, side: THREE.BackSide })));
  for (const [x, y, z, w, h, strength] of [[0, 9, 0, 7, 7, 5], [-9, 4, 3, 5, 4, 3.2], [8, 3, -5, 3, 5, 2]]) {
    const lamp = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(strength, strength * 0.94, strength * 0.84), side: THREE.DoubleSide }));
    lamp.position.set(x, y, z); lamp.lookAt(0, 0, 0); room.add(lamp);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(room, 0.03).texture;
  scene.environmentIntensity = ROOM;
  pmrem.dispose();

  scene.add(new THREE.HemisphereLight(0xfff3dd, 0x1c4144, 0.7));
  const sun = new THREE.DirectionalLight(0xfff0d6, SUN);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -6.5, right: 6.5, top: 6.5, bottom: -6.5, near: 1, far: 26 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; sun.shadow.radius = 5;
  scene.add(sun);

  const flat = (geometry, material, y) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.x = -Math.PI / 2; mesh.position.y = y;
    return mesh;
  };
  const texture = boardTexture();
  let plate = null;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const top = flat(new THREE.PlaneGeometry(BOARD, BOARD), new THREE.MeshStandardMaterial({ map: texture, roughness: 0.5 }), 0);
  top.receiveShadow = true; scene.add(top);
  const slab = new THREE.Shape(), half = BOARD / 2;
  slab.moveTo(-half, -half); slab.lineTo(half, -half); slab.lineTo(half, half); slab.lineTo(-half, half); slab.closePath();
  const base = flat(new THREE.ExtrudeGeometry(slab, { depth: 0.3, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.06, bevelSegments: 4 }), new THREE.MeshStandardMaterial({ color: 0x17363a, roughness: 0.42 }), -0.361);
  scene.add(base);
  const table = flat(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.34 }), -0.42);
  table.receiveShadow = true; base.castShadow = true; scene.add(table);

  const geometries = pieceGeometries();
  const materials = {
    w: new THREE.MeshStandardMaterial({ color: WOOD.w, roughness: 0.36 }),
    b: new THREE.MeshStandardMaterial({ color: WOOD.b, roughness: 0.07, metalness: 0.35, envMapIntensity: 2.1 }),
  };
  const inlay = { w: new THREE.MeshStandardMaterial({ color: 0x5d3f22, roughness: 0.6 }), b: new THREE.MeshStandardMaterial({ color: ACCENT, roughness: 0.35 }) };
  function buildPiece(code) {
    const [color, type] = code, group = new THREE.Group();
    geometries[type].forEach((geometry, index) => {
      const detail = (type === 'n' && index > 1) || (type === 'b' && index === 1);
      const mesh = new THREE.Mesh(geometry, detail ? inlay[color] : materials[color]);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    });
    // Knights stand three-quarters on, so the profile stays readable from behind.
    if (type === 'n') group.rotation.y = color === 'w' ? 0.75 : Math.PI + 0.75;
    group.userData = { code };
    return group;
  }

  const pieces = new Map(), marks = new THREE.Group();
  scene.add(marks);
  const tweens = new Set();
  let state = null, frame = 0, visible = true, drag = null, toppled = null, focusSquare = null;
  let side = 0, disposed = false;

  function invalidate() { if (!frame && visible && !disposed) frame = requestAnimationFrame(tick); }
  function tween(owner, duration, step, done, delay = 0) {
    for (const other of tweens) if (owner && other.owner === owner) tweens.delete(other);
    if (reducedMotion) { step(1); done?.(); invalidate(); return; }
    tweens.add({ owner, start: performance.now() + delay, duration, step, done });
    invalidate();
  }
  function tick(now) {
    frame = 0;
    for (const item of [...tweens]) {
      const t = clamp((now - item.start) / item.duration, 0, 1);
      if (now >= item.start) item.step(t);
      if (t === 1) { tweens.delete(item); item.done?.(); }
    }
    aim();
    renderer.render(scene, camera);
    if (tweens.size) invalidate();
  }

  const corners = [];
  for (const x of [-BOARD / 2 - 0.08, BOARD / 2 + 0.08]) for (const z of [-BOARD / 2 - 0.08, BOARD / 2 + 0.08]) corners.push(new THREE.Vector3(x, -0.4, z), new THREE.Vector3(x * 0.85, 1.7, z * 0.85));
  const look = new THREE.Vector3(), probe = new THREE.Vector3(), forward = new THREE.Vector3();
  // Finds the closest distance at which the whole board and its pieces fit.
  function aim() {
    const angle = side, pitch = PITCH;
    const direction = probe.set(Math.sin(angle) * Math.cos(pitch), Math.sin(pitch), Math.cos(angle) * Math.cos(pitch)).clone();
    forward.set(Math.sin(angle), 0, Math.cos(angle));
    let near = 8, far = 70, shift = 0;
    for (let i = 0; i < 16; i++) {
      const distance = (near + far) / 2;
      look.copy(forward).multiplyScalar(shift);
      camera.position.copy(look).addScaledVector(direction, distance);
      camera.lookAt(look); camera.updateMatrixWorld();
      let left = 0, low = Infinity, high = -Infinity;
      for (const corner of corners) {
        probe.copy(corner).project(camera);
        left = Math.max(left, Math.abs(probe.x)); low = Math.min(low, probe.y); high = Math.max(high, probe.y);
      }
      const middle = (low + high) / 2;
      shift -= middle * distance * Math.tan(camera.fov * Math.PI / 360) / Math.max(0.35, Math.sin(pitch)) * 0.8;
      if (left > 0.985 || (high - low) / 2 > 0.975) near = distance; else far = distance;
    }
    sun.position.set(Math.cos(angle) * -5 + Math.sin(angle) * -2, 11, Math.sin(angle) * 5 + Math.cos(angle) * -2);
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height; camera.updateProjectionMatrix();
    invalidate();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), point = new THREE.Vector3();
  function cast(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2);
    ray.setFromCamera(pointer, camera);
  }
  function groundSquare() {
    if (!ray.ray.intersectPlane(ground, point)) return null;
    const file = Math.floor(point.x + 4), row = Math.floor(point.z + 4);
    return file < 0 || file > 7 || row < 0 || row > 7 ? null : String.fromCharCode(97 + file) + (8 - row);
  }
  // Tall pieces overlap the squares behind them. The square under the pointer
  // wins when it is a legal target; otherwise the visible piece does.
  function squareAt(clientX, clientY) {
    cast(clientX, clientY);
    const square = groundSquare();
    if (drag || state?.targets.some(target => target.square === square)) return square;
    const [hit] = ray.intersectObjects([...pieces.values()], true);
    if (!hit) return square;
    let object = hit.object;
    while (object && !object.userData.code) object = object.parent;
    for (const [name, piece] of pieces) if (piece === object) return name;
    return square;
  }

  const tile = new THREE.PlaneGeometry(1, 1), dot = new THREE.CircleGeometry(0.15, 28), ring = new THREE.RingGeometry(0.4, 0.47, 40);
  const outline = new THREE.Shape(); outline.moveTo(-0.5, -0.5); outline.lineTo(0.5, -0.5); outline.lineTo(0.5, 0.5); outline.lineTo(-0.5, 0.5); outline.closePath();
  const hole = new THREE.Shape(); hole.moveTo(-0.44, -0.44); hole.lineTo(-0.44, 0.44); hole.lineTo(0.44, 0.44); hole.lineTo(0.44, -0.44); hole.closePath(); outline.holes.push(hole);
  const border = new THREE.ExtrudeGeometry(outline, { depth: 0.002, bevelEnabled: false });
  const paint = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false });
  const paints = { last: paint(0xf6d58a, 0.42), selected: paint(ACCENT, 0.72), check: paint(0xe2543f, 0.78), target: paint(0x0c2427, 0.5), capture: paint(0xe2543f, 0.85), hint: paint(ACCENT, 0.95), focus: paint(0xffffff, 0.95) };
  function mark(square, geometry, material, y) {
    const mesh = flat(geometry, material, y), [x, z] = place(square);
    mesh.position.x = x; mesh.position.z = z; mesh.renderOrder = y * 1000;
    marks.add(mesh); return mesh;
  }
  let arrowKey = '';
  const arrow = new THREE.Group(); scene.add(arrow);
  const arrowMaterial = new THREE.MeshBasicMaterial({ color: 0xe58f0a, toneMapped: false });
  function drawArrow(hint) {
    const key = hint ? hint.from + hint.to : '';
    if (key === arrowKey) return;
    arrowKey = key;
    arrow.traverse(object => object.geometry?.dispose());
    arrow.clear();
    if (!hint) { tween(arrow, 1, () => {}); return; }
    const [x1, z1] = place(hint.from), [x2, z2] = place(hint.to);
    const length = Math.hypot(x2 - x1, z2 - z1), height = 0.6 + length * 0.12;
    const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(x1, 0.12, z1), new THREE.Vector3((x1 + x2) / 2, height * 2, (z1 + z2) / 2), new THREE.Vector3(x2, 0.3, z2));
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.055, 10), arrowMaterial);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.42, 20), arrowMaterial);
    const up = new THREE.Vector3(0, 1, 0), tangent = new THREE.Vector3();
    const total = tube.geometry.index.count;
    tube.castShadow = tip.castShadow = true;
    arrow.add(tube, tip);
    tween(arrow, 520, t => {
      const e = Math.max(0.02, easeInOut(t));
      tube.geometry.setDrawRange(0, Math.floor(total * e / 60) * 60);
      curve.getPoint(e, tip.position); curve.getTangent(e, tangent);
      tip.quaternion.setFromUnitVectors(up, tangent.normalize());
      tip.position.addScaledVector(tangent, 0.12);
    });
  }

  function travel(piece, square, { hop = 0.35, duration = 340, delay = 0, done } = {}) {
    const [x, z] = place(square), start = piece.position.clone(), distance = Math.hypot(x - start.x, z - start.z);
    piece.visible = true;
    if (distance < 0.001 && start.y < 0.001) return;
    tween(piece, duration + Math.min(distance, 7) * 28, t => {
      const e = easeInOut(t);
      piece.position.set(start.x + (x - start.x) * e, start.y * (1 - e) + Math.sin(Math.PI * e) * hop, start.z + (z - start.z) * e);
    }, done, delay);
  }
  // A captured piece is knocked away in the direction of the blow.
  function knockOut(piece, from, square, delay) {
    const [x, z] = place(square), [fx, fz] = from ? place(from) : [x, z + 1];
    const length = Math.hypot(x - fx, z - fz) || 1, dx = (x - fx) / length, dz = (z - fz) / length;
    const axis = new THREE.Vector3(dz, 0, -dx), turn = piece.quaternion.clone(), spin = turn.clone();
    const wave = flat(new THREE.RingGeometry(0.42, 0.5, 48), paint(0xffffff, 0), 0.02);
    wave.position.x = x; wave.position.z = z; scene.add(wave);
    tween(wave, 460, t => { wave.scale.setScalar(1 + ease(t) * 1.1); wave.material.opacity = 0.7 * (1 - t); }, () => { scene.remove(wave); wave.geometry.dispose(); wave.material.dispose(); }, delay);
    tween(piece, 560, t => {
      const e = ease(t);
      piece.position.set(x + dx * e * 1.7, Math.sin(Math.PI * Math.min(1, t * 1.05)) * 0.9, z + dz * e * 1.7);
      piece.quaternion.copy(spin.setFromAxisAngle(axis, e * 2.3)).multiply(turn);
      piece.scale.setScalar(t < 0.45 ? 1 : Math.max(0.001, 1 - (t - 0.45) / 0.55));
    }, () => scene.remove(piece), delay);
  }
  function deal() {
    // New game: the ranks land one after another, back rank first.
    for (const [square, piece] of pieces) {
      const [x, z] = place(square), rank = Number(square[1]);
      const order = Math.min(rank - 1, 8 - rank) * 130 + Math.abs(x) * 34;
      piece.position.set(x, reducedMotion ? 0 : 5, z);
      piece.visible = reducedMotion;
      tween(piece, 520, t => {
        piece.visible = true;
        const fall = t < 0.62 ? 1 - (t / 0.62) ** 2 : Math.sin((t - 0.62) / 0.38 * Math.PI) * 0.035;
        piece.position.y = Math.max(0, fall * 5);
      }, () => { piece.position.y = 0; }, order);
    }
  }

  // Brilliant move: the room darkens, the piece leaps and spins, and on landing
  // it throws out light rings and shards of obsidian.
  let show = null;
  function stopCelebration() {
    if (!show) return;
    const { piece, turn, group, owner } = show;
    show = null;
    for (const item of tweens) if (item.owner === owner) tweens.delete(item);
    piece.rotation.y = turn; piece.position.y = 0;
    sun.intensity = SUN; scene.environmentIntensity = ROOM;
    scene.remove(group);
    group.traverse(object => { object.geometry?.dispose(); if (object.material !== materials.b) object.material?.dispose(); });
  }
  function celebrate(square) {
    stopCelebration();
    const piece = pieces.get(square);
    if (!piece || reducedMotion || drag) return;
    const [x, z] = place(square), group = new THREE.Group(), owner = {}, turn = piece.rotation.y;
    group.position.set(x, 0, z); scene.add(group);
    const glow = opacity => { const material = paint(BRILLIANT, opacity); material.side = THREE.DoubleSide; return material; };
    const rings = [0, 1, 2].map(() => { const wave = flat(new THREE.RingGeometry(0.44, 0.5, 64), glow(0), 0.03); group.add(wave); return wave; });
    const beam = new THREE.Mesh(new THREE.ConeGeometry(0.62, 7, 40, 1, true), glow(0)); beam.position.y = 3.5; group.add(beam);
    const shards = Array.from({ length: 22 }, (_, index) => {
      const shard = new THREE.Mesh(new THREE.ConeGeometry(0.07 + index % 3 * 0.03, 0.3 + index % 4 * 0.07, 3), index % 3 ? materials.b : glow(1));
      const angle = index / 22 * Math.PI * 2 + index % 2 * 0.2;
      shard.userData = { x: Math.cos(angle), z: Math.sin(angle), reach: 1.3 + index % 5 * 0.4, rise: 1.5 + index % 4 * 0.55 };
      shard.visible = false; group.add(shard); return shard;
    });
    show = { piece, turn, group, owner };
    const land = 0.42;
    tween(owner, 2100, t => {
      const dim = Math.min(1, t / 0.12, (1 - t) / 0.25);
      sun.intensity = SUN * (1 - 0.72 * dim); scene.environmentIntensity = ROOM * (1 - 0.5 * dim);
      beam.material.opacity = 0.2 * dim;
      const jump = Math.min(1, t / land);
      piece.position.y = Math.sin(Math.PI * jump) * 1.7;
      piece.rotation.y = turn + easeInOut(jump) * Math.PI * 2;
      const after = clamp((t - land) / (1 - land), 0, 1);
      rings.forEach((wave, index) => {
        const e = clamp(after * 1.5 - index * 0.2, 0, 1);
        wave.scale.setScalar(1 + ease(e) * (3.4 + index)); wave.material.opacity = e > 0 ? 0.9 * (1 - e) : 0;
      });
      for (const shard of shards) {
        const { x: dx, z: dz, reach, rise } = shard.userData, out = ease(after) * reach;
        shard.visible = after > 0 && after < 1;
        shard.position.set(dx * (0.3 + out), Math.max(0.05, Math.sin(Math.PI * Math.min(1, after * 1.15)) * rise), dz * (0.3 + out));
        shard.rotation.set(after * 9 * dz, after * 7, after * -9 * dx);
        shard.scale.setScalar(Math.max(0.001, 1 - after ** 3));
      }
    }, stopCelebration, tweens.size ? 420 : 0);
  }

  function update(next) {
    const after = parsePlacement(next.fen);
    const first = !state;
    const before = new Map([...pieces].map(([square, piece]) => [square, piece.userData.code]));
    const same = before.size === after.size && [...after].every(([square, code]) => before.get(square) === code);
    if (toppled && (!same || !next.mate)) { const king = toppled; toppled = null; tweens.forEach(item => { if (item.owner === king) tweens.delete(item); }); king.rotation.set(0, 0, 0); king.position.y = 0; }
    if (!same) {
      stopCelebration();
      const { moves, added, removed } = matchPieces(before, after, next.last);
      const fresh = first || (next.ply === 0 && moves.length + added.length > 2);
      const kept = new Map(pieces);
      for (const square of removed) {
        const piece = kept.get(square); pieces.delete(square);
        const promoted = next.last?.promotion && square === next.last.from;
        if (!fresh && !promoted && square === (next.last?.captureSquare ?? next.last?.to)) knockOut(piece, next.last.from, square, reducedMotion ? 0 : 190);
        else { for (const item of tweens) if (item.owner === piece) tweens.delete(item); scene.remove(piece); }
      }
      for (const [from] of moves) pieces.delete(from);
      for (const [from, square] of moves) {
        const piece = kept.get(from); pieces.set(square, piece);
        if (!fresh) travel(piece, square, { hop: piece.userData.code[1] === 'n' ? 1.5 : piece.position.y > 0.1 ? 0 : 0.32 });
      }
      for (const [square, code] of added) {
        const piece = buildPiece(code), start = !fresh && next.last?.promotion && square === next.last.to ? next.last.from : square, [x, z] = place(start);
        piece.position.set(x, 0, z); pieces.set(square, piece); scene.add(piece);
        if (start !== square) travel(piece, square, { hop: 0.9 });
        else if (!fresh) tween(piece, 260, t => piece.scale.setScalar(Math.max(0.01, ease(t))));
      }
      if (fresh) {
        deal();
      }
    } else if (!drag) {
      for (const [square, piece] of pieces) {
        const [x, z] = place(square), busy = [...tweens].some(item => item.owner === piece);
        if (!busy && piece !== toppled && piece !== show?.piece && Math.hypot(piece.position.x - x, piece.position.z - z) + piece.position.y > 0.01) travel(piece, square, { hop: 0, duration: 200 });
      }
    }

    const goal = next.orientation === 'b' ? Math.PI : 0;
    if (first) side = goal;
    else if (goal !== state.orientationAngle) {
      const from = side;
      tween('camera', 900, t => { side = from + (goal - from) * easeInOut(t); });
    }
    state = { ...next, orientationAngle: goal };
    renderMarks();
    drawArrow(next.hint);
    if (next.mate && !toppled) {
      const king = [...pieces].find(([square]) => square === next.check)?.[1];
      if (king) {
        toppled = king;
        const direction = king.userData.code[0] === 'w' ? 1 : -1;
        tween(king, 900, t => {
          const fall = t < 0.6 ? (t / 0.6) ** 2.6 : 1 - Math.abs(Math.sin((t - 0.6) / 0.4 * Math.PI)) * 0.07;
          king.rotation.z = direction * fall * (Math.PI / 2 - 0.09); king.position.y = 0.33 * fall;
        }, null, 520);
      }
    }
    invalidate();
  }
  function renderMarks() {
    marks.clear();
    const { last, selected, targets, check, hint } = state;
    if (last) for (const square of [last.from, last.to]) mark(square, tile, paints.last, 0.004);
    if (selected) mark(selected, tile, paints.selected, 0.006);
    if (check) mark(check, tile, paints.check, 0.007);
    for (const target of targets) mark(target.square, target.capture ? ring : dot, target.capture ? paints.capture : paints.target, 0.009);
    if (hint) for (const square of [hint.from, hint.to]) mark(square, border, paints.hint, 0.01);
    if (focusSquare) mark(focusSquare, border, paints.focus, 0.012);
  }

  function dragTo(square, clientX, clientY) {
    const piece = pieces.get(square);
    if (!piece) return;
    if (!drag) { stopCelebration(); drag = { piece, square }; for (const item of tweens) if (item.owner === piece) tweens.delete(item); }
    cast(clientX, clientY);
    if (ray.ray.intersectPlane(ground, point)) {
      piece.position.set(clamp(point.x, -5, 5), 0.45, clamp(point.z, -5, 5));
      invalidate();
    }
  }
  function endDrag() { drag = null; }

  // The viewpoint is fixed: a press either picks up a piece or does nothing.
  canvas.addEventListener('pointerdown', event => { if (event.button === 0) onPress?.(squareAt(event.clientX, event.clientY), canvas, event); });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerType === 'mouse' && !event.buttons) canvas.style.cursor = state?.canMove?.(squareAt(event.clientX, event.clientY)) ? 'pointer' : 'default';
  });
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('click', event => {
    const square = squareAt(event.clientX, event.clientY);
    if (square) onPick?.(square);
  });
  resize();

  const api = {
    canvas, update, squareAt, dragTo, endDrag, celebrate,
    focus(square) { focusSquare = square; if (state) { renderMarks(); invalidate(); } },
    // Where a square sits on the screen right now.
    screenPoint(square, height = 0) {
      const [x, z] = place(square), rect = canvas.getBoundingClientRect();
      probe.set(x, height, z).project(camera);
      return { x: rect.left + (probe.x + 1) / 2 * rect.width, y: rect.top + (1 - probe.y) / 2 * rect.height };
    },
    nameplate(name) { if (name !== plate) { plate = name; paintBoard(texture.image, name); texture.needsUpdate = true; invalidate(); } },
    dispose() {
      disposed = true; cancelAnimationFrame(frame); observer.disconnect(); tweens.clear();
      scene.traverse(object => { object.geometry?.dispose(); object.material?.dispose?.(); });
      texture.dispose(); scene.environment?.dispose(); renderer.dispose(); renderer.forceContextLoss(); canvas.remove();
    },
  };
  canvas.screenPoint = api.screenPoint;
  return api;
}
