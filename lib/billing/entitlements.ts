import { getRuntimeEnvVar } from '@/lib/cloudflare/env';

/**
 * PeerVault Modular Plan & Entitlement Architecture
 *
 * Currently runs in Early Access Preview Mode (`isBillingEnforced() === false`),
 * unlocking all Pro & Team features free while cleanly separating planned
 * commercial capabilities for future paid subscriptions or licensed enterprise
 * deployments without code rewrites.
 */

export type PlanTier = 'core' | 'pro' | 'enterprise';

export type FeatureKey =
  | 'unlimited_p2p_stream'
  | 'ecdh_aes_gcm'
  | 'post_quantum_ml_kem'
  | 'metadata_scrubbing'
  | 'extended_room_ttl'
  | 'priority_turn_relay'
  | 'webhook_audit_logs'
  | 'hardware_webauthn_receipt';

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  tagline: string;
  plannedPriceLabel: string;
  currentStatusLabel: string;
  highlights: string[];
  limits: {
    maxTtlHours: number;
    priorityTurn: boolean;
    coldSeedBufferGb: number;
  };
}

export interface FeatureAccessResult {
  allowed: boolean;
  previewUnlocked: boolean;
  requiredTier: PlanTier;
  badgeText: string;
}

export const PLAN_CATALOG: Record<PlanTier, PlanDefinition> = {
  core: {
    id: 'core',
    name: 'Core P2P',
    tagline: 'Direct browser-to-browser encrypted file streaming',
    plannedPriceLabel: '$0 / Free Core',
    currentStatusLabel: 'Active Free',
    highlights: [
      'Direct WebRTC DataChannel streaming (no artificial size wall)',
      'Automatic ECDH P-256 + AES-256-GCM encryption',
      'Shared SAS zero-MITM verification & BLAKE3 hashing',
      'Up to 24h link expiration and self-destruct limits',
    ],
    limits: {
      maxTtlHours: 24,
      priorityTurn: false,
      coldSeedBufferGb: 0,
    },
  },
  pro: {
    id: 'pro',
    name: 'Pro Vault',
    tagline: 'Hardened privacy, firewall relay & extended ephemeral rooms',
    plannedPriceLabel: '$12 / month (Planned)',
    currentStatusLabel: 'Unlocked Free in Preview',
    highlights: [
      'NIST FIPS 203 ML-KEM-1024 Post-Quantum Hybrid Key Lock',
      'Local JPEG / PNG / PDF EXIF & author metadata scrubbing',
      'Priority Cloudflare / Geo TURN fallback for strict NATs',
      'Extended up to 7-day room windows & priority resume bitmaps',
    ],
    limits: {
      maxTtlHours: 168,
      priorityTurn: true,
      coldSeedBufferGb: 100,
    },
  },
  enterprise: {
    id: 'enterprise',
    name: 'Team & Enterprise',
    tagline: 'Commercial licensing, compliance ledgers & embeddable SDK',
    plannedPriceLabel: 'Custom / Usage-Based',
    currentStatusLabel: 'Architecture Preview',
    highlights: [
      'Webhooks (Discord / Slack / SIEM) & WebAuthn delivery proofs',
      'Single-tenant TURN pools & dedicated KV / Durable Objects SLA',
      'White-label branding & embeddable Drop SDK architecture',
      'Commercial IP licensing & custom security compliance support',
    ],
    limits: {
      maxTtlHours: 720,
      priorityTurn: true,
      coldSeedBufferGb: 1000,
    },
  },
};

export const FEATURE_TIER_REQUIREMENTS: Record<FeatureKey, PlanTier> = {
  unlimited_p2p_stream: 'core',
  ecdh_aes_gcm: 'core',
  post_quantum_ml_kem: 'pro',
  metadata_scrubbing: 'pro',
  extended_room_ttl: 'pro',
  priority_turn_relay: 'pro',
  webhook_audit_logs: 'enterprise',
  hardware_webauthn_receipt: 'core',
};

/**
 * Toggle future paid enforcement globally via NEXT_PUBLIC_BILLING_ENFORCED=true
 * (or per-user license token verification once billing checkout is enabled).
 */
export function isBillingEnforced(): boolean {
  return getRuntimeEnvVar('NEXT_PUBLIC_BILLING_ENFORCED') === 'true';
}

const TIER_RANK: Record<PlanTier, number> = {
  core: 0,
  pro: 1,
  enterprise: 2,
};

export function getActivePlanTier(): PlanTier {
  if (typeof window === 'undefined') return 'core';
  const stored = window.localStorage.getItem('peervault_plan_tier') as PlanTier | null;
  if (stored && stored in TIER_RANK) return stored;
  return 'core';
}

export function checkFeatureAccess(
  feature: FeatureKey,
  currentTier: PlanTier = 'core'
): FeatureAccessResult {
  const requiredTier = FEATURE_TIER_REQUIREMENTS[feature];
  const enforced = isBillingEnforced();

  if (!enforced) {
    return {
      allowed: true,
      previewUnlocked: requiredTier !== 'core',
      requiredTier,
      badgeText:
        requiredTier === 'core'
          ? 'CORE'
          : requiredTier === 'pro'
          ? 'PRO PREVIEW · FREE'
          : 'TEAM PREVIEW · FREE',
    };
  }

  const allowed = TIER_RANK[currentTier] >= TIER_RANK[requiredTier];
  return {
    allowed,
    previewUnlocked: false,
    requiredTier,
    badgeText: requiredTier.toUpperCase(),
  };
}
