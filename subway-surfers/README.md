# Subway Surfers

Writing emails is boring, it doesn't have to be. Plays Subway Surfers gameplay
next to the message you write, from a random point each time and without
sound. Click it to pause.

- With reduced motion set in your system it stands still until you click it.
- On a phone it is in the composer's Options menu.
- The video comes from GitHub Pages (`bulwarkmail.github.io`), in short parts.
  Your browser loads them from there when you write a message, so GitHub sees
  its address. Nothing is sent along.

Until 1.2.1 the video came from YouTube. Plugins run in a sandbox now, and
YouTube's player doesn't start there.

Needs Bulwark 1.22.0 or later. Not affiliated with SYBO, the makers of Subway
Surfers.

## The video

It is SYBO's own "Subway Surfers (2024) - Gameplay [4K 9x16] No Copyright",
free to use, cut into eight parts of 24 seconds in
[bulwarkmail/subway-surfers-video](https://github.com/bulwarkmail/subway-surfers-video).
Each is made like this:

```bash
ffmpeg -ss 0 -t 24.13 -i in.mp4 -an -vf "scale=480:854,setsar=1" -c:v libx264 -crf 29 \
  -maxrate 950k -bufsize 1900k -pix_fmt yuv420p -movflags +faststart part-01.mp4
```

A plugin can load at most 25 MB at once, and GitHub Pages is meant for about
100 GB a month, so keep the parts small. With another number of parts, change
`COUNT` in `src/lib/parts.js`.
