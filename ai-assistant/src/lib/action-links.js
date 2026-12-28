/** Web addresses in a text: with a scheme or www., or a host with a path. */
const LINK_IN_TEXT = /(?:\bhttps?:\/\/|\bwww\.)[^\s<>"']+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/[^\s<>"']*/gi;
const linksIn = (value) => (String(value ?? '').match(LINK_IN_TEXT) ?? []).map((a) => a.replace(/[.,;:!?)\]]+$/, ''));

/** Links to show for confirmation, keeping the spelling from the action. */
export function untypedLinks(ctx, ...values) {
  const typed = new Set(linksIn(ctx?.userTyped).map((link) => link.toLowerCase()));
  return [...new Set(values.flatMap(linksIn).filter((link) => !typed.has(link.toLowerCase())))];
}

export const hasUntypedLink = (ctx, ...values) => untypedLinks(ctx, ...values).length > 0;
