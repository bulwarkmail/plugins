// The run itself, without any drawing: three lanes, trains and barriers that
// come towards the runner, and stamps to collect. Lengths are in metres,
// the runner stays at z = 0 and the world moves. It plays by itself; whoever
// steers takes over until they stop for a while.

export const LANES = [-1, 0, 1];
export const SPEED = 15;
export const ROW_GAP = 15;
export const VIEW = 95;
export const TRAIN_LENGTH = 9;
const JUMP = 6.6;
const GRAVITY = 18;
/** Lanes per second when changing lane. */
const SIDESTEP = 5;
/** The autopilot is back this long after the last key or tap. */
export const HANDS_OFF = 5;
export const TRIP_TIME = 1.2;

export function createGame(random = Math.random) {
  const game = {
    random, time: 0, distance: 0, lane: 0, x: 0, y: 0, vy: 0, open: 0, nextRow: 22,
    items: [], rows: [], stamps: 0, tripped: 0, steeredAt: -HANDS_OFF,
  };
  fill(game);
  return game;
}

/** One row of the track. `open` is the lane that can be run through, never more than one lane from the row before. */
function addRow(game, z) {
  const { random } = game;
  const choices = LANES.filter((lane) => Math.abs(lane - game.open) <= 1);
  const open = choices[Math.floor(random() * choices.length)];
  const barrier = random() < 0.25;
  for (const lane of LANES) {
    if (lane === open) continue;
    const roll = random();
    if (roll < 0.62) game.items.push({ kind: 'train', lane, z, length: TRAIN_LENGTH, look: Math.floor(random() * 3) });
    else if (roll < 0.8) game.items.push({ kind: 'barrier', lane, z: z + 3, length: 0 });
  }
  if (barrier) game.items.push({ kind: 'barrier', lane: open, z: z + 3, length: 0 });
  else for (let i = 0; i < 4; i++) game.items.push({ kind: 'stamp', lane: open, z: z + i * 2.2, length: 0 });
  game.rows.push({ z, open });
  game.open = open;
}

function fill(game) {
  while (game.nextRow < VIEW) {
    addRow(game, game.nextRow);
    game.nextRow += ROW_GAP;
  }
}

/** 'left', 'right' or 'jump' from the person at the keyboard. */
export function steer(game, move) {
  game.steeredAt = game.time;
  act(game, move);
}

export const isSteered = (game) => game.time - game.steeredAt < HANDS_OFF;

function act(game, move) {
  if (move === 'left') game.lane = Math.max(-1, game.lane - 1);
  else if (move === 'right') game.lane = Math.min(1, game.lane + 1);
  else if (move === 'jump' && game.y === 0) game.vy = JUMP;
}

function autopilot(game) {
  // The row whose trains are still beside the runner decides, then the next one.
  const row = game.rows.find((r) => r.z + TRAIN_LENGTH > -0.8);
  if (row && row.open !== game.lane && !blocked(game, row.open)) act(game, row.open < game.lane ? 'left' : 'right');
  if (game.items.some((i) => i.kind === 'barrier' && i.lane === game.lane && i.z > 0 && i.z < 5)) act(game, 'jump');
}

/** Whether a train stands beside the runner on the way to `lane`. */
function blocked(game, lane) {
  const next = game.lane + Math.sign(lane - game.lane);
  return game.items.some((i) => i.kind === 'train' && i.lane === next && i.z < 0.8 && i.z + i.length > -0.8);
}

export function step(game, seconds) {
  const dt = Math.min(seconds, 0.05);
  game.time += dt;
  game.tripped = Math.max(0, game.tripped - dt);
  if (!isSteered(game)) autopilot(game);

  const way = SPEED * dt * (game.tripped ? 0.55 : 1);
  game.distance += way;
  game.nextRow -= way;
  for (const item of game.items) item.z -= way;
  for (const row of game.rows) row.z -= way;

  const side = game.lane - game.x;
  game.x = Math.abs(side) <= SIDESTEP * dt ? game.lane : game.x + Math.sign(side) * SIDESTEP * dt;
  if (game.y > 0 || game.vy > 0) {
    game.vy -= GRAVITY * dt;
    game.y = Math.max(0, game.y + game.vy * dt);
    if (game.y === 0) game.vy = 0;
  }

  game.items = game.items.filter((item) => {
    if (item.z + item.length < -5) return false;
    const beside = Math.abs(item.lane - game.x) < 0.55 && item.z < 0.4 && item.z + item.length > -0.4;
    if (!beside) return true;
    if (item.kind === 'stamp') {
      if (game.y > 1) return true;
      game.stamps += 1;
      return false;
    }
    if (item.kind === 'barrier' && game.y > 0.55) return true;
    if (!game.tripped) {
      // A stumble costs the stamps; what was hit is out of the way.
      game.tripped = TRIP_TIME;
      game.stamps = 0;
    }
    return false;
  });
  game.rows = game.rows.filter((row) => row.z + TRAIN_LENGTH > -5);
  fill(game);
  return game;
}
