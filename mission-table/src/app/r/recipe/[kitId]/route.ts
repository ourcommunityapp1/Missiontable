import { NextResponse, type NextRequest } from 'next/server';
import { supabase } from '@/lib/supabase';
import { recordMemberAction } from '@/lib/memberActions';

export const dynamic = 'force-dynamic';

const SOURCE_RE = /^[a-z0-9_]{1,32}$/;

/**
 * Recipe links in kit emails: /r/recipe/<kitId>?m=<member token>&src=kit_email
 * Logs `recipe_opened` for that member, then forwards to the kit's own recipe
 * address. Never forwards anywhere else, so it can't be used as an open redirect.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ kitId: string }> }) {
  const { kitId } = await params;
  const home = new URL('/', req.url);
  if (!/^[0-9a-f-]{36}$/i.test(kitId)) return NextResponse.redirect(home, 302);

  const { data: kit } = await supabase
    .from('kits')
    .select('group_id, recipe_url')
    .eq('id', kitId)
    .maybeSingle() as unknown as { data: { group_id: string; recipe_url: string | null } | null };

  let dest: URL | null = null;
  try {
    if (kit?.recipe_url) {
      const u = new URL(kit.recipe_url);
      if (u.protocol === 'https:' || u.protocol === 'http:') dest = u;
    }
  } catch { /* bad stored URL */ }

  const token = req.nextUrl.searchParams.get('m');
  const src = req.nextUrl.searchParams.get('src');
  if (kit && token) {
    await recordMemberAction(kit.group_id, token, {
      action: 'recipe_opened',
      target: kitId,
      source: src && SOURCE_RE.test(src) ? src : 'email',
      meta: { via: 'email' },
    });
  }

  const res = NextResponse.redirect(dest ?? (kit ? new URL(`/group/${kit.group_id}`, req.url) : home), 302);
  res.headers.set('Cache-Control', 'no-store');
  res.headers.set('Referrer-Policy', 'no-referrer');
  return res;
}
