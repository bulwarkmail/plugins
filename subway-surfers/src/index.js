// Gameplay next to the message you write, streamed in parts from GitHub.

import * as React from 'react';
import host from '@plugin-host';
import { Button, Stack, Text } from '@plugin-host/ui';
import { COUNT, loadPart } from './lib/parts.js';

const h = React.createElement;
const FILL = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' };

export function Video() {
  // Two players take turns: one shows a part while the other has the next ready.
  const players = [React.useRef(null), React.useRef(null)];
  const [front, setFront] = React.useState(0);
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const run = React.useRef(null);

  React.useEffect(() => {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const urls = ['', ''];
    const state = { part: Math.floor(Math.random() * COUNT), front: 0, live: true };
    setFailed(false);
    setFront(0);

    const load = async (player) => {
      const url = await loadPart(host, state.part);
      if (!state.live) { URL.revokeObjectURL(url); return; }
      state.part += 1;
      if (urls[player]) URL.revokeObjectURL(urls[player]);
      urls[player] = url;
      players[player].current.src = url;
    };
    const fail = (err) => {
      if (!state.live) return;
      host.log.warn('subway-surfers: could not load the video', err);
      setFailed(true);
    };
    let next;
    const prepare = () => { next = load(1 - state.front); next.catch(() => {}); };
    // With reduced motion the first picture stands until someone clicks.
    const play = () => players[state.front].current?.play().catch(() => {});
    state.ended = async () => {
      try {
        await next;
        if (!state.live) return;
        state.front = 1 - state.front;
        await play();
        setFront(state.front);
        prepare();
      } catch (err) { fail(err); }
    };
    run.current = state;
    load(0).then(() => { if (!state.live) return; if (!calm) void play(); prepare(); }).catch(fail);
    return () => { state.live = false; for (const url of urls) if (url) URL.revokeObjectURL(url); };
  }, [attempt]);

  if (failed) {
    return h('div', { style: { padding: 16 } }, h(Stack, { gap: 3 },
      h(Text, null, host.i18n.t('video.failed')),
      h(Button, { variant: 'secondary', onClick: () => setAttempt((n) => n + 1) }, host.i18n.t('video.retry'))));
  }
  const toggle = () => {
    const player = players[front].current;
    if (player.paused) void player.play().catch(() => {}); else player.pause();
  };
  return h('button', {
    type: 'button', onClick: toggle, 'aria-label': host.i18n.t('video.toggle'),
    style: { position: 'relative', display: 'block', width: '100%', height: '100%', padding: 0, border: 0, background: '#000', cursor: 'pointer', outlineOffset: -2 },
  }, players.map((ref, i) => h('video', {
    key: i, ref, muted: true, playsInline: true, preload: 'auto', 'data-part': i === front ? 'front' : 'next',
    style: { ...FILL, visibility: i === front ? 'visible' : 'hidden' }, onEnded: () => run.current.ended(),
  })));
}

export const slots = {
  'composer-sidebar-right': { component: Video, order: 100, fill: true },
};

export function activate() {}
