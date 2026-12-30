# Subway Runner

A little runner next to the message you write. An envelope runs along the
tracks, dodges trains, jumps over barriers and collects stamps.

It plays by itself. To steer, click the left or right side of the panel to
change lanes and the middle to jump, or click it once and use the arrow keys.
A few seconds after your last move it goes on alone. Running into something
costs your stamps.

![The runner next to a new message](media/screenshots/1-composer.webp)

- It follows the light and dark theme.
- With reduced motion set in your system it stands still until you click it.
- On a phone it is in the composer's Options menu.
- Everything is drawn by the plugin. Nothing is loaded from other sites.

Until 1.2.1 this plugin showed a gameplay video from YouTube. Plugins run in a
sandbox, and YouTube's player doesn't start there. The id is still
`subway-surfers`, so that installed copies update. Not affiliated with SYBO or
the game Subway Surfers.

Needs Bulwark 1.22.0 or later.

## Development

`src/lib/game.js` is the run without any drawing, `src/lib/draw.js` draws it on
a canvas, `src/index.js` is the panel. The tests let it play for ten minutes
and expect no stumble.
