import { NextResponse, type NextRequest } from 'next/server';
import { recordMemberAction } from '@/lib/memberActions';

export const dynamic = 'force-dynamic';

/**
 * Logs one member action from the group page (src/lib/memberActionsClient.ts).
 * POST so tokens stay out of URLs and logs. Sent with navigator.sendBeacon,
 * so the body may arrive as text/plain.
 * Body: { g: groupId, t: memberToken, a: action, target?, src?, meta? }
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const ok = await recordMemberAction(body.g, body.t, { action: body.a, target: body.target, source: body.src, meta: body.meta });
  return new NextResponse(null, { status: ok ? 204 : 400, headers: { 'Cache-Control': 'no-store' } });
}
