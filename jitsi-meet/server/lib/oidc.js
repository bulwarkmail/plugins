const DISCOVERY_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
let discoveryCache = null;
let discoveryCacheExpiry = 0;

/**
 * Fetch the OIDC discovery document for the given issuer.
 */
async function fetchDiscovery(issuerUrl) {
  if (discoveryCache && Date.now() < discoveryCacheExpiry) return discoveryCache;

  const url = `${issuerUrl.replace(/\/+$/, '')}/.well-known/openid-configuration`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`OIDC discovery failed: HTTP ${res.status}`);

  discoveryCache = await res.json();
  discoveryCacheExpiry = Date.now() + DISCOVERY_CACHE_TTL_MS;
  return discoveryCache;
}

/**
 * Whether the access token is a JWT that names `audience` as its aud, azp or
 * client_id. Reads the claims only: the issuer has to have accepted the
 * token first.
 */
function isIssuedFor(token, audience) {
  let claims;
  try {
    claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  } catch {
    return false;
  }
  return [claims?.aud, claims?.azp, claims?.client_id].flat().includes(audience);
}

/**
 * Verify a Bearer token by calling the OIDC userinfo endpoint.
 * Returns the user info (including email, name, etc.) on success, or null on failure.
 * With an `audience`, the token also has to be issued for that application.
 */
export async function verifyToken(token, issuerUrl, audience = '') {
  try {
    const discovery = await fetchDiscovery(issuerUrl);
    if (!discovery.userinfo_endpoint) {
      throw new Error('OIDC discovery missing userinfo_endpoint');
    }

    const res = await fetch(discovery.userinfo_endpoint, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) return null;
    if (audience && !isIssuedFor(token, audience)) {
      console.error('Token refused: it is not a JWT whose aud, azp or client_id is OIDC_AUDIENCE');
      return null;
    }

    return await res.json();
  } catch (err) {
    console.error('Token verification failed:', err.message);
    return null;
  }
}
