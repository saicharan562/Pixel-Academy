import dns from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * SSRF guard for server-side fetches of user-supplied URLs (e.g. campaign landing pages).
 *
 * Any staff user can hand us a URL; without this a request to `http://169.254.169.254/…` or
 * `http://localhost:6379/…` would let us read cloud metadata / internal services and feed the
 * result back into the pipeline. We therefore: require http(s), resolve the host, and reject if
 * ANY resolved address is loopback/private/link-local/CGNAT/etc. Redirects are validated per hop
 * by the caller (fetch with `redirect: 'manual'`), so an allowed host can't 302 to an internal one.
 *
 * NB: this does not defeat DNS rebinding (a TOCTOU between our lookup and fetch's own lookup).
 * The pipeline's human-review gate contains the residual risk; pin to the resolved IP if that
 * assumption ever changes.
 */

/** True if an IPv4 dotted-quad is in a private/reserved/non-public range. */
function isPrivateV4(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  if (a === 0) return true; // 0.0.0.0/8 "this host"
  if (a === 10) return true; // private
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local + AWS/GCP metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a === 192 && b === 0) return true; // 192.0.0/24 IETF, 192.0.2/24 TEST-NET
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18/15
  if (a >= 224) return true; // multicast (224/4) + reserved (240/4) + broadcast
  return false;
}

/** True if an IPv6 address is loopback/unspecified/ULA/link-local/multicast (or a mapped private v4). */
function isPrivateV6(ip: string): boolean {
  const addr = ip.toLowerCase().split('%')[0]; // strip any zone id
  if (addr === '::1' || addr === '::') return true;
  // IPv4-mapped (::ffff:a.b.c.d) — classify by the embedded v4.
  const mapped = addr.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateV4(mapped[1]);
  const head = addr.split(':')[0] ?? '';
  const n = parseInt(head, 16);
  if (Number.isNaN(n)) return true; // unparseable → treat as unsafe
  if ((n & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((n & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((n & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return isPrivateV4(ip);
  if (v === 6) return isPrivateV6(ip);
  return true; // not a recognisable IP → unsafe
}

export class SsrfError extends Error {}

/**
 * Validate that `rawUrl` is a public http(s) URL whose host resolves only to public addresses.
 * Throws {@link SsrfError} otherwise. Call this on the initial URL AND on every redirect target.
 */
export async function assertPublicHttpUrl(rawUrl: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SsrfError('Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SsrfError(`Unsupported URL scheme: ${url.protocol}`);
  }
  const host = url.hostname;

  // A literal IP host: check it directly (no DNS needed).
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new SsrfError('URL resolves to a non-public address');
    return;
  }

  // Resolve the hostname; reject if ANY answer is a private/reserved address.
  let addrs: { address: string }[];
  try {
    addrs = await dns.lookup(host, { all: true });
  } catch {
    throw new SsrfError('Could not resolve URL host');
  }
  if (addrs.length === 0 || addrs.some((a) => isPrivateAddress(a.address))) {
    throw new SsrfError('URL resolves to a non-public address');
  }
}
