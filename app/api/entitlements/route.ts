import { NextResponse } from 'next/server';
import { PLAN_CATALOG, isBillingEnforced } from '@/lib/billing/entitlements';

export const dynamic = 'force-dynamic';

/**
 * Exposes current billing enforcement state and planned commercial catalog.
 * Ready for signed license JWT or payment provider webhook verification when enabled.
 */
export async function GET() {
  const enforced = isBillingEnforced();

  return NextResponse.json(
    {
      billingEnforced: enforced,
      previewAllUnlocked: !enforced,
      plans: Object.values(PLAN_CATALOG),
    },
    {
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    }
  );
}
