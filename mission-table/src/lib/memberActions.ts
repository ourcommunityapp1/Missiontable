import { supabase } from './supabase';
import { getMemberIdForToken } from './queries';
import { trackServer } from './mixpanelServer';
import type { MemberActionInsert } from './database.types';

/**
 * Member action log (table member_actions, migration 011): one row per tap,
 * link click or "seen" moment on a member's group page, and per click on a
 * tracked email link. Never throws: analytics must not break the page.
 */

const ACTION_RE = /^[a-z][a-z0-9_]{1,47}$/;
const SOURCE_RE = /^[a-z0-9_]{1,32}$/;

/** Taps without a name of their own: kept in the table, not sent to Mixpanel (labels can hold names). */
const GENERIC = new Set(['button_tapped', 'link_clicked']);

export type MemberActionInput = {
  action: unknown;
  target?: unknown;
  source?: unknown;
  meta?: unknown;
};

function clean(input: MemberActionInput) {
  const action = typeof input.action === 'string' && ACTION_RE.test(input.action) ? input.action : null;
  if (!action) return null;
  const target = typeof input.target === 'string' && input.target.trim() ? input.target.trim().slice(0, 160) : null;
  const source = typeof input.source === 'string' && SOURCE_RE.test(input.source) ? input.source : null;
  let meta: MemberActionInsert['meta'] = null;
  if (input.meta && typeof input.meta === 'object' && !Array.isArray(input.meta)) {
    const s = JSON.stringify(input.meta);
    if (s.length <= 1000) meta = JSON.parse(s) as MemberActionInsert['meta'];
  }
  return { action, target, source, meta };
}

export async function insertMemberAction(groupId: string, memberId: string, token: string, input: MemberActionInput): Promise<boolean> {
  const row = clean(input);
  if (!row) return false;
  if (process.env.DISABLE_VIEW_TRACKING === '1') return true; // local testing
  try {
    await supabase.from('member_actions').insert({ group_id: groupId, member_id: memberId, ...row });
  } catch (err) {
    console.error('member action insert failed:', err);
  }
  if (!GENERIC.has(row.action)) {
    await trackServer(row.action, token, {
      group_id: groupId,
      ...(row.target ? { target: row.target } : {}),
      ...(row.source ? { source: row.source } : {}),
    });
  }
  return true;
}

/** Checks the member link, then records. Returns false when the token isn't a member of the group. */
export async function recordMemberAction(groupId: unknown, token: unknown, input: MemberActionInput): Promise<boolean> {
  if (typeof groupId !== 'string' || typeof token !== 'string' || !groupId || !token) return false;
  const memberId = await getMemberIdForToken(groupId, token).catch(() => null);
  if (!memberId) return false;
  return insertMemberAction(groupId, memberId, token, input);
}

/**
 * A member's recipe link in a kit email: goes through /r/recipe/<kitId>, which
 * logs `recipe_opened` and forwards to that kit's own recipe address.
 */
export function recipeRedirectUrl(kitId: string, memberToken: string, source: string): string {
  return `https://missiontable.org/r/recipe/${kitId}?m=${encodeURIComponent(memberToken)}&src=${source}`;
}
