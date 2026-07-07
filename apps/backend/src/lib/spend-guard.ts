import { connection } from '../jobs/queues.js';
import { resolveSpendConfig } from './app-settings.js';
import { rateLimited } from './errors.js';
import { logger } from './logger.js';

/**
 * Spend governor (§ Content cost controls). Meters and caps real-money provider spend so a
 * bug, abuse, or a viral spike can't run up an unbounded API bill. Costs are abstract
 * "credits" (a proxy for provider $) charged at the user-triggered action, enforced against a
 * per-user + global daily cap and a global kill switch (all configured in Settings).
 *
 * Counters live in Redis, keyed by day, TTL 48h — cheap and self-expiring. Caps default to 0
 * (unlimited) so the feature is opt-in and never blocks an unconfigured install; the cost is
 * always surfaced to the UI regardless.
 */

import { CONTENT_ACTION_COST } from '@pixel/shared';

/** Credit cost per user-triggered paid action — single source of truth in shared. */
export const ACTION_COST = CONTENT_ACTION_COST;
export type SpendAction = keyof typeof ACTION_COST;

const today = () => new Date().toISOString().slice(0, 10);
const userKey = (userId: string) => `spend:${userId}:${today()}`;
const globalKey = () => `spend:global:${today()}`;
const TTL = 48 * 3600;

/** Credits a user has spent today. */
export async function usedToday(userId: string): Promise<number> {
  const v = await connection.get(userKey(userId));
  return v ? Number(v) : 0;
}

export async function getSpendStatus(userId: string) {
  const cfg = await resolveSpendConfig();
  return { used: await usedToday(userId), dailyCap: cfg.dailyCap, killSwitch: cfg.killSwitch };
}

/**
 * Reserve budget for an action BEFORE spending. Throws (429) if the kill switch is on or a cap
 * would be exceeded — the increment is rolled back on rejection so a blocked action costs nothing.
 * Returns the credits charged.
 */
export async function chargeSpend(userId: string, action: SpendAction): Promise<number> {
  const cfg = await resolveSpendConfig();
  if (cfg.killSwitch) throw rateLimited('Content generation is paused by an admin (spend kill switch is on).');

  const cost = ACTION_COST[action];
  const uk = userKey(userId);
  const userTotal = await connection.incrby(uk, cost);
  await connection.expire(uk, TTL);
  if (cfg.dailyCap > 0 && userTotal > cfg.dailyCap) {
    await connection.decrby(uk, cost);
    throw rateLimited(`Daily budget reached (${cfg.dailyCap} credits used). Try again tomorrow or raise the cap in Settings.`);
  }

  if (cfg.globalCap > 0) {
    const gk = globalKey();
    const globalTotal = await connection.incrby(gk, cost);
    await connection.expire(gk, TTL);
    if (globalTotal > cfg.globalCap) {
      await connection.decrby(uk, cost);
      await connection.decrby(gk, cost);
      throw rateLimited('The workspace daily spend limit has been reached. Contact an admin.');
    }
  }

  logger.info({ userId, action, cost, userTotal }, '[spend] charged');
  return cost;
}
