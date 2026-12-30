// The video is cut into short parts, so that it starts quickly and only what
// is watched is loaded. They are on GitHub Pages: a release's files can't be
// read by other sites, and a page's can.

export const BASE = 'https://bulwarkmail.github.io/subway-surfers-video/';
export const COUNT = 8;

export const partUrl = (index) => `${BASE}part-${String((index % COUNT) + 1).padStart(2, '0')}.mp4`;

/** A part as a blob address; the caller revokes it. The host fetches it, a frame can't. */
export async function loadPart(api, index) {
  const res = await api.http.fetch(partUrl(index));
  if (!res.ok) throw new Error(`${partUrl(index)} answered ${res.status}`);
  return URL.createObjectURL(new Blob([res.bodyBytes], { type: 'video/mp4' }));
}
