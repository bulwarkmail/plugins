// Draws a game onto a 2D canvas: flat colours, one vanishing point.

import { LANES, SPEED, VIEW } from './game.js';

const DAY = {
  sky: '#bfe3f2', far: '#8fbccf', wall: '#d98f5c', wallDark: '#b8703f', window: '#fbe7c2', ground: '#cbb393', bed: '#a98f70',
  sleeper: '#7a5c42', rail: '#e9eef0', barrier: '#ffffff', stripe: '#d8382f', post: '#5b6770',
};
const NIGHT = {
  sky: '#182338', far: '#25344f', wall: '#4a3a5c', wallDark: '#352945', window: '#ffce73', ground: '#3b3a49', bed: '#2c2b38',
  sleeper: '#50465a', rail: '#9fb0c4', barrier: '#e8ecf2', stripe: '#e0524a', post: '#77849a',
};
const TRAINS = [
  { front: '#2f7fd1', side: '#235f9d', roof: '#5aa0e6' },
  { front: '#e0912f', side: '#ab6c1f', roof: '#f4b25d' },
  { front: '#3d9a63', side: '#2c7148', roof: '#62bd86' },
];
const LANE = 1.5;
const CAMERA = { up: 3.7, back: 5.2 };
const TRACK = 2.55;

export function draw(pen, width, height, game, { dark = false } = {}) {
  const ink = dark ? NIGHT : DAY;
  const focal = Math.min(width * 1.12, height * 0.72);
  const horizon = height * 0.3;
  const sway = game.x * LANE * 0.55;
  const at = (x, y, z) => {
    const s = focal / (z + CAMERA.back);
    return [width / 2 + (x - sway) * s, horizon + (CAMERA.up - y) * s, s];
  };
  const near = -CAMERA.back + 0.9;
  const shape = (color, ...points) => {
    pen.fillStyle = color;
    pen.beginPath();
    points.forEach(([x, y], i) => (i ? pen.lineTo(x, y) : pen.moveTo(x, y)));
    pen.closePath();
    pen.fill();
  };
  const flat = (color, x1, x2, z1, z2, y = 0) => shape(color, at(x1, y, z1), at(x2, y, z1), at(x2, y, z2), at(x1, y, z2));
  /** Offset of something that repeats every `gap` metres. */
  const roll = (gap) => gap - (game.distance % gap);

  pen.fillStyle = ink.sky;
  pen.fillRect(0, 0, width, height);
  // A skyline that stays where it is.
  pen.fillStyle = ink.far;
  const block = Math.max(width, 260) / 9;
  for (let i = -1; i < 11; i++) {
    const tall = [0.5, 0.85, 0.6, 1, 0.7, 0.45, 0.9][(i + 7) % 7] * height * 0.12;
    pen.fillRect(Math.round(i * block - sway * 6), horizon - tall, Math.ceil(block) + 1, tall + 2);
  }
  pen.fillStyle = ink.ground;
  pen.fillRect(0, horizon, width, height - horizon);

  flat(ink.bed, -TRACK, TRACK, near, VIEW);
  for (let z = roll(1.6) - 6.4; z < 46; z += 1.6) {
    if (z < near) continue;
    for (const lane of LANES) flat(ink.sleeper, lane * LANE - 0.6, lane * LANE + 0.6, z, z + 0.42);
  }
  for (const lane of LANES) for (const side of [-0.42, 0.42]) flat(ink.rail, lane * LANE + side - 0.045, lane * LANE + side + 0.045, near, VIEW);

  // Houses along the track, the far ones first.
  for (let z = roll(12) + 84, n = Math.floor(game.distance / 12) + 7; z > -14; z -= 12, n--) {
    const from = Math.max(z, near);
    const to = z + 10.4;
    if (to <= near) continue;
    for (const side of [-1, 1]) {
      const tall = 4.4 + ((n * 7 + side * 3 + 100) % 5) * 0.8;
      const x = side * 4.1;
      const paint = (n + (side > 0 ? 1 : 0)) % 2 ? ink.wall : ink.wallDark;
      // The front faces the camera, the long side the track.
      if (z >= near) shape(ink.wallDark, at(x, 0, z), at(x + side * 9, 0, z), at(x + side * 9, tall, z), at(x, tall, z));
      shape(paint, at(x, 0, from), at(x, 0, to), at(x, tall, to), at(x, tall, from));
      if (z < 48) for (let w = 0; w < 3; w++) for (let floor = 0; floor < 2; floor++) {
        const z1 = z + 1.2 + w * 3.1;
        if (z1 < near) continue;
        const y = 1.3 + floor * 1.7;
        shape(ink.window, at(x, y, z1), at(x, y, z1 + 1.5), at(x, y + 0.95, z1 + 1.5), at(x, y + 0.95, z1));
      }
    }
  }

  const train = (item) => {
    const { front, side, roof } = TRAINS[item.look];
    const x = item.lane * LANE;
    const [l, r, top] = [x - 0.62, x + 0.62, 2.35];
    const z1 = Math.max(item.z, near);
    const z2 = item.z + item.length;
    if (z2 <= near) return;
    shape(roof, at(l, top, z1), at(r, top, z1), at(r, top, z2), at(l, top, z2));
    if (l > sway) shape(side, at(l, 0.12, z1), at(l, 0.12, z2), at(l, top, z2), at(l, top, z1));
    if (r < sway) shape(side, at(r, 0.12, z1), at(r, 0.12, z2), at(r, top, z2), at(r, top, z1));
    if (item.z < near) return;
    const face = (color, x1, x2, y1, y2) => shape(color, at(x1, y1, z1), at(x2, y1, z1), at(x2, y2, z1), at(x1, y2, z1));
    face(front, l, r, 0.12, top);
    face(ink.post, l + 0.12, r - 0.12, 1.25, 2.05);
    face('#dff1f7', l + 0.17, r - 0.17, 1.3, 2);
    face('#fff3b8', l + 0.14, l + 0.36, 0.5, 0.72);
    face('#fff3b8', r - 0.36, r - 0.14, 0.5, 0.72);
  };

  const barrier = (item) => {
    if (item.z < near) return;
    const x = item.lane * LANE;
    const face = (color, x1, x2, y1, y2) => shape(color, at(x1, y1, item.z), at(x2, y1, item.z), at(x2, y2, item.z), at(x1, y2, item.z));
    face(ink.post, x - 0.52, x - 0.42, 0, 0.8);
    face(ink.post, x + 0.42, x + 0.52, 0, 0.8);
    face(ink.barrier, x - 0.62, x + 0.62, 0.42, 0.8);
    for (let i = 0; i < 3; i++) shape(ink.stripe, at(x - 0.55 + i * 0.42, 0.42, item.z), at(x - 0.35 + i * 0.42, 0.42, item.z), at(x - 0.22 + i * 0.42, 0.8, item.z), at(x - 0.42 + i * 0.42, 0.8, item.z));
  };

  // A postage stamp, turning.
  const stamp = (item) => {
    if (item.z < near) return;
    const [x, y, s] = at(item.lane * LANE, 0.75 + Math.sin(game.time * 4 + item.lane) * 0.06, item.z);
    const w = 0.42 * s * Math.max(0.25, Math.abs(Math.cos(game.time * 2.4)));
    const h = 0.5 * s;
    pen.fillStyle = '#fffaf0';
    pen.fillRect(x - w / 2, y - h / 2, w, h);
    pen.fillStyle = '#f2b51d';
    pen.fillRect(x - w * 0.36, y - h * 0.37, w * 0.72, h * 0.74);
  };

  const things = [...game.items].sort((a, b) => b.z - a.z);
  const paint = (item) => ({ train, barrier, stamp })[item.kind](item);
  // What reaches past the runner on both sides is drawn before it, unless it is in front.
  for (const item of things) if (item.z >= 0 || item.kind === 'train') paint(item);
  runner(pen, at, game, dark);
  for (const item of things) if (item.z < 0 && item.kind !== 'train') paint(item);
}

/** An envelope on legs, seen from behind. */
function runner(pen, at, game, dark) {
  const [x, foot, s] = at(game.x * LANE, game.y, 0);
  const [, ground] = at(game.x * LANE, 0, 0);
  const air = game.y > 0;
  const swing = air ? 0.55 : Math.sin(game.distance * (2 * Math.PI) / (SPEED * 0.42));
  const tilt = (game.lane - game.x) * 0.16 + (game.tripped ? Math.sin(game.time * 26) * 0.14 : 0);

  pen.fillStyle = dark ? 'rgba(0,0,0,.45)' : 'rgba(40,28,16,.3)';
  pen.beginPath();
  pen.ellipse(x, ground, 0.42 * s, 0.1 * s, 0, 0, 2 * Math.PI);
  pen.fill();

  pen.save();
  pen.translate(x, foot);
  pen.rotate(tilt);
  pen.lineCap = 'round';
  pen.lineJoin = 'round';
  pen.strokeStyle = dark ? '#c9d4e6' : '#2c3947';
  pen.lineWidth = 0.1 * s;
  for (const side of [-1, 1]) {
    // Of the two legs one is up while the other pushes off.
    const lift = Math.max(0, side * swing) * 0.3;
    pen.beginPath();
    pen.moveTo(side * 0.17 * s, -0.5 * s);
    pen.lineTo(side * 0.21 * s, (-0.27 - lift * 0.5) * s);
    pen.lineTo(side * 0.18 * s, (-0.04 - lift) * s);
    pen.stroke();
    pen.beginPath();
    pen.moveTo(side * 0.5 * s, -0.95 * s);
    pen.lineTo(side * 0.66 * s, (-0.78 - side * swing * 0.16) * s);
    pen.stroke();
  }
  const bob = air ? 0 : Math.abs(swing) * 0.04;
  const [w, h, top] = [1.05 * s, 0.72 * s, (-1.2 - bob) * s];
  pen.fillStyle = '#fffaf0';
  pen.strokeStyle = '#d3342c';
  pen.lineWidth = 0.055 * s;
  pen.beginPath();
  pen.roundRect(-w / 2, top, w, h, 0.07 * s);
  pen.fill();
  pen.stroke();
  pen.beginPath();
  pen.moveTo(-w / 2, top + 0.04 * s);
  pen.lineTo(0, top + h * 0.58);
  pen.lineTo(w / 2, top + 0.04 * s);
  pen.stroke();
  pen.restore();
}
