import { describe, expect, it } from 'vitest';
import { HANDS_OFF, createGame, isSteered, step, steer } from '../src/lib/game.js';

/** The same run every time for a seed (mulberry32). */
function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const run = (game, seconds, fps = 60) => {
  let trips = 0;
  for (let i = 0; i < seconds * fps; i++) {
    const before = game.tripped;
    step(game, 1 / fps);
    if (game.tripped > before) trips++;
  }
  return trips;
};

describe('the run', () => {
  it.each([60, 30, 20])('plays by itself for ten minutes without a stumble at %i frames a second', (fps) => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const game = createGame(seeded(seed));
      expect(run(game, 600, fps)).toBe(0);
      expect(game.stamps).toBeGreaterThan(500);
      expect(game.items.length).toBeLessThan(60);
    }
  });

  it('lets the person steer, and takes over again when they stop', () => {
    const game = createGame(seeded(1));
    steer(game, 'left');
    steer(game, 'left');
    expect(game.lane).toBe(-1);
    expect(isSteered(game)).toBe(true);
    run(game, HANDS_OFF + 0.1);
    expect(isSteered(game)).toBe(false);
  });

  it('costs the stamps to run into something, once', () => {
    const game = createGame(seeded(1));
    game.stamps = 7;
    game.items = [{ kind: 'barrier', lane: 0, z: 1, length: 0 }, { kind: 'barrier', lane: 0, z: 1.2, length: 0 }];
    game.rows = [];
    steer(game, 'none');
    expect(run(game, 0.5)).toBe(1);
    expect(game.stamps).toBe(0);
  });
});
