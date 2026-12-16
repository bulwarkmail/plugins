// Domains and addresses: which senders and recipients are outside the safe
// domains, and which sender checks failed.

export function normaliseDomain(raw) {
  let d = String(raw ?? '').trim().toLowerCase();
  if (!d) return '';
  d = d.replace(/^@/, '');
  d = d.replace(/^\*\./, '');
  d = d.replace(/^https?:\/\//, '');
  d = d.replace(/\/.*$/, '');
  return d;
}

/** A list setting (array) or the old comma-separated text, as domains. */
export function parseDomains(input) {
  if (!input) return [];
  const list = Array.isArray(input) ? input : String(input).split(/[\s,;]+/);
  return list.map(normaliseDomain).filter(Boolean);
}

/** The bare address from "Name <addr>" (how the host formats recipients) or a plain "addr". */
export function addressOf(value) {
  const s = String(value || '').trim();
  const m = s.match(/<([^<>]*)>\s*$/);
  return (m ? m[1] : s).trim();
}

export function domainOf(address) {
  const addr = addressOf(address);
  const at = addr.lastIndexOf('@');
  if (at < 0) return '';
  return addr.slice(at + 1).trim().toLowerCase();
}

export function isSafeDomain(domain, list) {
  if (!domain) return false;
  return list.some((d) => d && (domain === d || domain.endsWith(`.${d}`)));
}

/** Recipients of an outgoing message whose domain isn't safe. */
export function externalRecipients(email, safeDomains, includeCcBcc) {
  const fields = includeCcBcc ? ['to', 'cc', 'bcc'] : ['to'];
  const out = [];
  for (const field of fields) {
    for (const addr of email?.[field] || []) {
      const domain = domainOf(addr);
      if (domain && !isSafeDomain(domain, safeDomains)) out.push({ field, address: addressOf(addr), domain });
    }
  }
  return out;
}

/** Senders of a message whose domain isn't safe. */
export function externalSenders(email, safeDomains) {
  if (!email || !Array.isArray(email.from)) return [];
  return email.from
    .map((s) => ({ name: s?.name || '', email: s?.email || '', domain: domainOf(s?.email) }))
    .filter((s) => s.domain && !isSafeDomain(s.domain, safeDomains));
}

// Any result other than a pass is suspicious.
const SPF_BAD = new Set(['fail', 'softfail', 'temperror', 'permerror']);
const DKIM_BAD = new Set(['fail', 'policy', 'temperror', 'permerror']);
const IPREV_BAD = new Set(['fail', 'temperror', 'permerror']);

function dmarcFailed(dmarc) {
  if (!dmarc) return false;
  if (['fail', 'permerror', 'temperror'].includes(dmarc.result)) return true;
  return dmarc.result === 'none' && (dmarc.policy === 'reject' || dmarc.policy === 'quarantine');
}

/** The sender checks that failed: "SPF", "DKIM", "DMARC", "rDNS". */
export function authFailures(email) {
  const auth = email?.auth;
  if (!auth) return [];
  const fails = [];
  if (auth.spf && SPF_BAD.has(auth.spf.result)) fails.push('SPF');
  if (auth.dkim && DKIM_BAD.has(auth.dkim.result)) fails.push('DKIM');
  if (dmarcFailed(auth.dmarc)) fails.push('DMARC');
  if (auth.iprev && IPREV_BAD.has(auth.iprev.result)) fails.push('rDNS');
  return fails;
}
