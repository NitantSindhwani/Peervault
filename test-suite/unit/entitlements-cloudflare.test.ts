import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getKVBinding, getRuntimeEnvVar } from '@/lib/cloudflare/env';
import { checkFeatureAccess, isBillingEnforced } from '@/lib/billing/entitlements';

const CF_CONTEXT_SYM = Symbol.for('__cloudflare-context__');

describe('Cloudflare Context & Entitlements Resolution', () => {
  it('resolves bindings and env secrets from @opennextjs/cloudflare runtime context before process.env', async () => {
    const g = globalThis as unknown as Record<symbol | string, unknown>;
    const prevCf = g[CF_CONTEXT_SYM];
    const prevTestVar = process.env.TEST_PEERVAULT_VAR;

    const fakeKv = {
      get: async (k: string) => `val:${k}`,
      put: async () => {},
    };

    try {
      process.env.TEST_PEERVAULT_VAR = 'from-node';
      g[CF_CONTEXT_SYM] = {
        env: {
          TEST_PEERVAULT_VAR: 'from-cf-context',
          SIGNAL_KV: fakeKv,
        },
      };

      assert.equal(getRuntimeEnvVar('TEST_PEERVAULT_VAR'), 'from-cf-context');
      const kv = getKVBinding('SIGNAL_KV');
      assert.ok(kv);
      assert.equal(await kv.get('room_1', 'text'), 'val:room_1');
    } finally {
      if (prevCf === undefined) {
        delete g[CF_CONTEXT_SYM];
      } else {
        g[CF_CONTEXT_SYM] = prevCf;
      }
      if (prevTestVar === undefined) {
        delete process.env.TEST_PEERVAULT_VAR;
      } else {
        process.env.TEST_PEERVAULT_VAR = prevTestVar;
      }
    }
  });

  it('unlocks Pro & Enterprise features in preview mode and enforces tiers when NEXT_PUBLIC_BILLING_ENFORCED=true', () => {
    const prevBilling = process.env.NEXT_PUBLIC_BILLING_ENFORCED;
    try {
      delete process.env.NEXT_PUBLIC_BILLING_ENFORCED;
      assert.equal(isBillingEnforced(), false);
      assert.equal(checkFeatureAccess('post_quantum_ml_kem', 'core').allowed, true);
      assert.equal(checkFeatureAccess('webhook_audit_logs', 'core').allowed, true);

      process.env.NEXT_PUBLIC_BILLING_ENFORCED = 'true';
      assert.equal(isBillingEnforced(), true);
      assert.equal(checkFeatureAccess('post_quantum_ml_kem', 'core').allowed, false);
      assert.equal(checkFeatureAccess('post_quantum_ml_kem', 'pro').allowed, true);
      assert.equal(checkFeatureAccess('webhook_audit_logs', 'pro').allowed, false);
      assert.equal(checkFeatureAccess('webhook_audit_logs', 'enterprise').allowed, true);
    } finally {
      if (prevBilling === undefined) {
        delete process.env.NEXT_PUBLIC_BILLING_ENFORCED;
      } else {
        process.env.NEXT_PUBLIC_BILLING_ENFORCED = prevBilling;
      }
    }
  });
});
