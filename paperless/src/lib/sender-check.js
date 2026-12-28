// Whether something is done with a new message on its own (a Paperless rule,
// the automatic forwarding of e-invoices). paperless and e-invoice are built
// one by one, so each has this file; a test keeps the two the same.

/**
 * Whether a message is one to leave to the user: marked as junk or phishing, or
 * with sender checks that speak against it. A DMARC pass settles it, and so
 * does a DKIM pass unless DMARC failed. A message without results passes.
 * @param {{ keywords?: string[], auth?: { spf?: { result: string }, dkim?: { result: string, all?: { result: string }[] }, dmarc?: { result: string, policy?: string } } }} email
 */
export function isDoubtful(email) {
  const keywords = new Set((email?.keywords || []).map((k) => String(k).toLowerCase()));
  if (keywords.has('$phishing') || (keywords.has('$junk') && !keywords.has('$notjunk'))) return true;
  const { spf, dkim, dmarc } = email?.auth || {};
  const failed = (check) => check?.result === 'fail' || check?.result === 'permerror';
  if (dmarc?.result === 'pass') return false;
  if (failed(dmarc)) return true;
  // `result` is the first signature's; `all` has every one.
  const signatures = dkim?.all ?? (dkim ? [dkim] : []);
  if (signatures.some((s) => s.result === 'pass')) return false;
  if (failed(spf)) return true;
  if (spf?.result === 'pass') return false;
  // Nothing passed. Stalwart before 1.0 writes dmarc=none with the domain's policy next to it.
  return spf?.result === 'softfail' || signatures.some(failed) || /^(?:quarantine|reject)$/i.test(dmarc?.policy ?? '');
}
