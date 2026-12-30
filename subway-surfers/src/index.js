// A runner next to the message you write. It plays by itself; click the
// panel or use the arrow keys to steer.

import * as React from 'react';
import host from '@plugin-host';
import { createGame, step, steer } from './lib/game.js';
import { draw } from './lib/draw.js';

const KEYS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'jump', ' ': 'jump' };

export function Runner() {
  const canvasRef = React.useRef(null);
  const gameRef = React.useRef(null);
  const wakeRef = React.useRef(() => {});

  React.useEffect(() => {
    const canvas = canvasRef.current;
    const pen = canvas.getContext('2d');
    const game = createGame();
    gameRef.current = game;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let last = 0;
    let frame = 0;

    const paint = () => {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !height) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      const [w, h] = [Math.round(width * scale), Math.round(height * scale)];
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      pen.setTransform(scale, 0, 0, scale, 0, 0);
      // The frame's document has the color-scheme of the user's theme.
      draw(pen, width, height, game, { dark: getComputedStyle(document.documentElement).colorScheme.includes('dark') });
    };
    const loop = (now) => {
      step(game, last ? (now - last) / 1000 : 0);
      last = now;
      paint();
      frame = requestAnimationFrame(loop);
    };
    wakeRef.current = () => { if (!frame) frame = requestAnimationFrame(loop); };
    const resized = new ResizeObserver(paint);
    resized.observe(canvas);
    // With reduced motion it stands still until someone wants to play.
    if (calm) { for (let i = 0; i < 100; i++) step(game, 0.05); paint(); } else wakeRef.current();
    return () => { cancelAnimationFrame(frame); resized.disconnect(); };
  }, []);

  const move = (what) => { wakeRef.current(); steer(gameRef.current, what); };
  return React.createElement('canvas', {
    ref: canvasRef,
    role: 'img',
    tabIndex: 0,
    'aria-label': host.i18n.t('plugin.name'),
    style: { display: 'block', width: '100%', height: '100%', outlineOffset: -2, touchAction: 'manipulation' },
    onPointerDown: (e) => {
      const box = e.currentTarget.getBoundingClientRect();
      const part = (e.clientX - box.left) / box.width;
      move(part < 1 / 3 ? 'left' : part > 2 / 3 ? 'right' : 'jump');
    },
    onKeyDown: (e) => {
      if (!KEYS[e.key]) return;
      e.preventDefault();
      move(KEYS[e.key]);
    },
  });
}

export const slots = {
  'composer-sidebar-right': { component: Runner, order: 100, fill: true },
};

export function activate() {}
