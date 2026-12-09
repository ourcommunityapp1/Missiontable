'use server';

import { sendAppEmail, type AppEmailResult } from '@/lib/appEmail';
import { supabase } from '@/lib/supabase';
import { revalidatePath } from 'next/cache';
import { getMembersForGroup, getGroupHosts, authorizeHostForGroup } from '@/lib/queries';
import { esc } from '@/lib/escapeHtml';
import { trackServer } from '@/lib/mixpanelServer';
import { recipeRedirectUrl } from '@/lib/memberActions';
import type { KitRow } from '@/lib/database.types';
import { Resend } from 'resend';

export async function updateChatLink(token: string, groupId: string, chatLink: string | null) {
  if (!(await authorizeHostForGroup(token, groupId))) throw new Error('Not authorized');

  const { error } = await supabase
    .from('groups')
    .update({ chat_link: chatLink || null })
    .eq('id', groupId);

  if (error) throw new Error('Failed to update chat link');
}

export async function approveMember(token: string, membershipId: string, groupId: string) {
  if (!(await authorizeHostForGroup(token, groupId))) throw new Error('Not authorized');

  const { error } = await supabase
    .from('memberships')
    .update({ status: 'accepted', updated_at: new Date().toISOString() })
    .eq('id', membershipId)
    .eq('group_id', groupId);

  if (error) throw new Error('Failed to approve member');

  // Fetch member info for welcome email
  const { data: membership } = await supabase
    .from('memberships')
    .select('member_id')
    .eq('id', membershipId)
    .single() as unknown as { data: { member_id: string } | null };

  if (!membership) return;

  const { data: member } = await supabase
    .from('members')
    .select('name, email, member_token')
    .eq('id', membership.member_id)
    .single() as unknown as { data: { name: string; email: string; member_token: string } | null };

  if (member?.email) {
    try {
      const resend = new Resend(process.env.RESEND_API_KEY);
      const groupUrl = `https://missiontable.org/group/${groupId}?token=${member.member_token}&src=welcome_email`;
      await resend.emails.send({
        from: 'Mission Table <noreply@requesttojoin.missiontable.org>',
        to: member.email,
        subject: "You've been approved — welcome to your Mission Table group",
        html: `
          <p>Hi ${esc(member.name)},</p>
          <p>Great news — your host has approved your request to join the Mission Table group!</p>
          <p>You can view your group page, see who else is in the group, and find the monthly kit here:</p>
          <p>
            <a href="${groupUrl}" style="background:#000;color:#fff;padding:12px 24px;text-decoration:none;font-family:sans-serif;font-weight:bold;display:inline-block">
              View Your Group →
            </a>
          </p>
          <p>Your host will send a monthly kit before each gathering with a recipe, scripture, and prayer requests. Keep an eye on your inbox!</p>
          <p>— The Mission Table Team</p>
        `,
      });
      await trackServer('member_approved', member.member_token, { group_id: groupId });
    } catch (err) {
      console.error('Member welcome email failed:', err);
    }
  }
}

export async function resendKit(token: string, kitId: string, groupId: string, groupDisplayName: string) {
  if (!(await authorizeHostForGroup(token, groupId))) throw new Error('Not authorized');

  const { data: kit } = await supabase
    .from('kits')
    .select('*')
    .eq('id', kitId)
    .single() as unknown as { data: KitRow | null };

  if (!kit || kit.group_id !== groupId) throw new Error('Kit not found');

  const hostEmails = (await getGroupHosts(groupId)).map((h) => h.email).filter(Boolean);

  const members = await getMembersForGroup(groupId);
  if (members.accepted.length === 0 && hostEmails.length === 0) return;

  const resend = new Resend(process.env.RESEND_API_KEY);
  const dateLabel = new Date(kit.meeting_date + 'T00:00:00').toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  function buildHtml(k: KitRow, groupUrl: string, recipeHref: string | null = k.recipe_url) {
    return `
      <div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#333">
        <h2 style="font-size:24px;margin-bottom:4px">${esc(groupDisplayName)} — ${dateLabel} Kit</h2>
        <p style="color:#888;margin-top:0;margin-bottom:20px">Your monthly gathering kit is ready.</p>

        <div style="border:2px solid #000;padding:20px;margin-bottom:32px;background:#FBF9F4">
          <p style="margin:0 0 14px;font-size:14px;color:#555;line-height:1.5">
            Your group page is where you can see who else is gathering with you, find this kit anytime, and receive future kits from your host.
          </p>
          <a href="${groupUrl}" style="background:#000;color:#fff;padding:12px 24px;text-decoration:none;font-family:sans-serif;font-weight:bold;font-size:14px;display:inline-block;letter-spacing:0.05em">
            VIEW YOUR GROUP PAGE →
          </a>
        </div>

        ${k.recipe_name ? `
        <h3 style="font-size:14px;text-transform:uppercase;letter-spacing:0.08em;border-top:2px solid #000;padding-top:16px;margin-top:0">Recipe</h3>
        <p style="margin:4px 0">${recipeHref ? `<a href="${esc(recipeHref)}" style="color:#000;font-weight:bold">${esc(k.recipe_name)}</a>` : esc(k.recipe_name)}</p>
        ${k.side_dish ? `<p style="color:#555;font-size:14px">Side dish: ${esc(k.side_dish)}</p>` : ''}
        ` : ''}

        ${k.scripture_text ? `
        <h3 style="font-size:14px;text-transform:uppercase;letter-spacing:0.08em;border-top:2px solid #000;padding-top:16px;margin-top:24px">Scripture</h3>
        <blockquote style="border-left:3px solid #000;margin:8px 0;padding:0 0 0 16px;font-style:italic;color:#333">${esc(k.scripture_text)}</blockquote>
        ${k.scripture_reference ? `<p style="font-size:13px;color:#555;margin-top:4px">— ${esc(k.scripture_reference)}</p>` : ''}
        ` : ''}

        ${k.commentary ? `
        <h3 style="font-size:14px;text-transform:uppercase;letter-spacing:0.08em;border-top:2px solid #000;padding-top:16px;margin-top:24px">Commentary</h3>
        <p style="white-space:pre-line">${esc(k.commentary)}</p>
        ` : ''}

        ${k.prayer_requests ? `
        <h3 style="font-size:14px;text-transform:uppercase;letter-spacing:0.08em;border-top:2px solid #000;padding-top:16px;margin-top:24px">Prayer Requests</h3>
        <p style="white-space:pre-line">${esc(k.prayer_requests)}</p>
        ` : ''}

        ${k.gathering_prompt ? `
        <h3 style="font-size:14px;text-transform:uppercase;letter-spacing:0.08em;border-top:2px solid #000;padding-top:16px;margin-top:24px">Gathering Prompt</h3>
        <p style="white-space:pre-line">${esc(k.gathering_prompt)}</p>
        ` : ''}
      </div>
    `;
  }

  try {
    for (const member of members.accepted) {
      const memberGroupUrl = `https://missiontable.org/group/${groupId}?token=${member.member_token}&src=kit_resend`;
      await resend.emails.send({
        from: 'Mission Table <noreply@requesttojoin.missiontable.org>',
        to: member.email,
        subject: `${groupDisplayName} — ${dateLabel} Kit`,
        html: buildHtml(kit, memberGroupUrl, kit.recipe_url ? recipeRedirectUrl(kit.id, member.member_token, 'kit_resend') : null),
      });
      await trackServer('kit_email_sent', member.member_token, {
        group_id: groupId,
        kit_id: kitId,
        meeting_date: kit.meeting_date,
        resend: true,
      });
    }
    for (const hostEmail of hostEmails) {
      await resend.emails.send({
        from: 'Mission Table <noreply@requesttojoin.missiontable.org>',
        to: hostEmail,
        subject: `[Your copy] ${groupDisplayName} — ${dateLabel} Kit`,
        html: buildHtml(kit, `https://missiontable.org/group/${groupId}`),
      });
    }
  } catch (err) {
    console.error('Kit resend failed:', err);
  }
}

// ─── Gathering loop ───────────────────────────────────────────────────────────

export async function saveHostNote(
  token: string,
  groupId: string,
  meetingDate: string,
  kind: 'rsvp' | 'thanks',
  body: string,
  skip: boolean,
): Promise<{ success: true } | { success: false; error: string }> {
  if (!(await authorizeHostForGroup(token, groupId))) return { success: false, error: 'Could not verify your host account.' };
  if (kind !== 'rsvp' && kind !== 'thanks') return { success: false, error: 'Invalid note.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate)) return { success: false, error: 'Invalid date.' };
  const { data: sentAlready } = await supabase
    .from('gathering_sends').select('id').eq('group_id', groupId).eq('meeting_date', meetingDate).eq('kind', kind).maybeSingle();
  if (sentAlready) return { success: false, error: 'This note has already been sent.' };

  const { error } = await supabase.from('host_notes').upsert(
    { group_id: groupId, meeting_date: meetingDate, kind, body: body.trim().slice(0, 2000) || null, skip, updated_at: new Date().toISOString() },
    { onConflict: 'group_id,meeting_date,kind' },
  );
  if (error) return { success: false, error: 'Could not save your note. Please try again.' };
  await trackServer('host_note_saved', token, { group_id: groupId, kind, meeting_date: meetingDate, skip, has_body: !!body.trim() });
  revalidatePath(`/host/${token}`);
  return { success: true };
}

export async function setAutoMessages(token: string, groupId: string, on: boolean) {
  if (!(await authorizeHostForGroup(token, groupId))) throw new Error('Not authorized');
  const { error } = await supabase.from('groups').update({ auto_messages: !!on }).eq('id', groupId);
  if (error) throw new Error('Failed to update setting');
  await trackServer('auto_messages_toggled', token, { group_id: groupId, on: !!on });
  revalidatePath(`/host/${token}`);
}

/** Emails members who haven't put the group app on their phone yet. */
export async function sendMembersAppEmail(token: string, groupId: string): Promise<AppEmailResult> {
  if (!(await authorizeHostForGroup(token, groupId))) return { success: false, error: 'Could not verify your host account.' };
  const res = await sendAppEmail(groupId);
  if (res.success) await trackServer('app_email_sent', token, { group_id: groupId, recipients: res.recipients, sent: res.sent });
  revalidatePath(`/host/${token}`);
  return res;
}
