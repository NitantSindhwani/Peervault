/**
 * Shared Cloudflare Workers (@opennextjs/cloudflare) and Node runtime
 * environment + KV binding resolver.
 *
 * OpenNext attaches Worker bindings and secrets on
 * `globalThis[Symbol.for('__cloudflare-context__')].env` rather than only on
 * `process.env`, so API routes read from both transparently.
 */

export interface KVStoreBinding {
  get(key: string, type: 'text'): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

const CF_CONTEXT_SYMBOL = Symbol.for('__cloudflare-context__');

function getCloudflareEnvMap(): Record<string, unknown> | null {
  try {
    const g = globalThis as unknown as Record<symbol | string, unknown>;
    const cfContext = g[CF_CONTEXT_SYMBOL] as { env?: Record<string, unknown> } | undefined;
    if (cfContext?.env && typeof cfContext.env === 'object') {
      return cfContext.env;
    }
    const legacyEnv = (g.__env__ as Record<string, unknown> | undefined) || (g.env as Record<string, unknown> | undefined);
    if (legacyEnv && typeof legacyEnv === 'object') {
      return legacyEnv;
    }
    return null;
  } catch {
    return null;
  }
}

export function getRuntimeEnvVar(name: string): string | undefined {
  try {
    const cfEnv = getCloudflareEnvMap();
    const cfValue = cfEnv?.[name];
    if (typeof cfValue === 'string' && cfValue.length > 0) {
      return cfValue;
    }
    if (typeof process !== 'undefined' && process.env) {
      const procVal = process.env[name];
      if (typeof procVal === 'string' && procVal.length > 0) {
        return procVal;
      }
    }
  } catch {
    // Ignore restricted globals in sandboxed runtimes
  }
  return undefined;
}

export function getKVBinding<T extends KVStoreBinding = KVStoreBinding>(bindingName = 'SIGNAL_KV'): T | null {
  try {
    const cfEnv = getCloudflareEnvMap();
    const fromCf = cfEnv?.[bindingName] as Partial<T> | undefined;
    if (fromCf && typeof fromCf.get === 'function' && typeof fromCf.put === 'function') {
      return fromCf as T;
    }

    if (typeof process !== 'undefined' && process.env) {
      const procBinding = (process.env as unknown as Record<string, unknown>)[bindingName] as Partial<T> | undefined;
      if (procBinding && typeof procBinding.get === 'function' && typeof procBinding.put === 'function') {
        return procBinding as T;
      }
    }

    const g = globalThis as unknown as Record<string, unknown>;
    const globalBinding = g[bindingName] as Partial<T> | undefined;
    if (globalBinding && typeof globalBinding.get === 'function' && typeof globalBinding.put === 'function') {
      return globalBinding as T;
    }
  } catch {
    return null;
  }
  return null;
}
