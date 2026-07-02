import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { env, isProd } from '../config/env.js';
import { logger } from './logger.js';

// Warn loudly if we're deriving the encryption key from the auth secret in production:
// rotating JWT_REFRESH_SECRET would then make every stored API key undecryptable.
if (!env.SETTINGS_ENCRYPTION_KEY && isProd) {
  logger.warn(
    '[settings] SETTINGS_ENCRYPTION_KEY is unset — deriving the secret-settings key from ' +
      'JWT_REFRESH_SECRET. Set SETTINGS_ENCRYPTION_KEY explicitly so rotating auth secrets ' +
      'does not orphan stored API keys.',
  );
}

/**
 * Reversible encryption for secret app_settings values (API keys entered in the UI).
 * AES-256-GCM: authenticated, so tampering is detected on decrypt. The 32-byte key is
 * derived (scrypt) from SETTINGS_ENCRYPTION_KEY, or JWT_REFRESH_SECRET as a fallback so
 * the feature works with no extra config in dev.
 *
 * Stored format: `v1:<iv-hex>:<tag-hex>:<ciphertext-hex>`. The version prefix lets us
 * rotate the scheme later without ambiguity.
 */

const KEY = scryptSync(env.SETTINGS_ENCRYPTION_KEY ?? env.JWT_REFRESH_SECRET, 'pixel.settings.v1', 32);

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

/**
 * Returns null if the value is malformed or fails authentication (e.g. the encryption key
 * changed). A decrypt failure is logged as a warning (not silently swallowed) so an orphaned
 * secret is diagnosable rather than looking like "never configured". `label` names the key
 * for the log without ever logging the value.
 */
export function decryptSecret(stored: string, label = 'secret'): string | null {
  try {
    const [ver, ivHex, tagHex, dataHex] = stored.split(':');
    if (ver !== 'v1' || !ivHex || !tagHex || !dataHex) {
      logger.warn({ label }, '[settings] stored secret is malformed; treating as unset');
      return null;
    }
    const decipher = createDecipheriv('aes-256-gcm', KEY, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    logger.warn(
      { label },
      '[settings] failed to decrypt a stored secret (encryption key changed?). Re-enter it in Settings.',
    );
    return null;
  }
}

/** Last 4 chars of a secret, for a "•••• 1a2b" hint in the UI. */
export function last4(secret: string): string | null {
  return secret.length >= 4 ? secret.slice(-4) : null;
}
