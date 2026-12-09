'use client';

import { useEffect, useRef } from 'react';

/**
 * Client side of the member action log (see src/lib/memberActions.ts).
 *
 * - `startMemberActions` (called once by MemberApp) records the visit and
 *   which email brought the member (?src=…), then logs every tap on a
 *   button, tab or link on the page with one listener.
 * - Name a tap with `data-track="recipe_opened"` (and optionally
 *   `data-track-target`). Unnamed buttons are logged as `button_tapped` with
 *   their label; links to other sites as `outside_link_clicked` with the
 *   site and path (never the query string).
 * - `useSeen` logs once per visit when something scrolls into view.
 *
 * Sent with navigator.sendBeacon so clicks that leave the page still arrive.
 */

type Ctx = { groupId: string; token: string; source: string | null };
let ctx: Ctx | null = null;
const seenOnce = new Set<string>();

export function logAction(action: string, target?: string | null, meta?: Record<string, unknown>) {
  if (!ctx || typeof window === 'undefined') return;
  const body = JSON.stringify({ g: ctx.groupId, t: ctx.token, a: action, target: target ?? undefined, src: ctx.source ?? undefined, meta });
  try {
    if (navigator.sendBeacon && navigator.sendBeacon('/api/act', new Blob([body], { type: 'text/plain' }))) return;
  } catch { /* fall through */ }
  void fetch('/api/act', { method: 'POST', body, keepalive: true }).catch(() => {});
}

function labelOf(el: Element): string {
  const raw = el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.textContent || '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, 60);
}

function linkTarget(a: HTMLAnchorElement): { external: boolean; target: string } {
  try {
    const u = new URL(a.href, window.location.href);
    const external = u.origin !== window.location.origin;
    if (u.protocol === 'mailto:' || u.protocol === 'tel:' || u.protocol === 'sms:') return { external: true, target: u.protocol.replace(':', '') };
    return { external, target: external ? `${u.hostname}${u.pathname}`.slice(0, 160) : u.pathname };
  } catch {
    return { external: false, target: '' };
  }
}

function onClick(e: MouseEvent) {
  const start = e.target as Element | null;
  if (!start || !start.closest) return;
  const el = start.closest('[data-track], a[href], button, [role="tab"], [role="button"], summary');
  if (!el || el.closest('[data-track-off]')) return;
  const named = el.getAttribute('data-track');
  if (named) {
    logAction(named, el.getAttribute('data-track-target') || (el instanceof HTMLAnchorElement ? linkTarget(el).target : null));
    return;
  }
  if (el instanceof HTMLAnchorElement) {
    const { external, target } = linkTarget(el);
    logAction(external ? 'outside_link_clicked' : 'link_clicked', target, { label: labelOf(el) });
    return;
  }
  if ((el as HTMLButtonElement).disabled) return;
  logAction('button_tapped', labelOf(el));
}

/** Call once when the member app mounts. Returns a cleanup function. */
export function startMemberActions(groupId: string, token: string, meta: Record<string, unknown>): () => void {
  let source: string | null = null;
  try {
    const p = new URLSearchParams(window.location.search);
    source = p.get('src') || (p.get('rsvp') ? 'rsvp_email' : p.get('install') === '1' ? 'app_email' : p.get('source') === 'app' ? 'home_screen' : null);
    if (source && !/^[a-z0-9_]{1,32}$/.test(source)) source = null;
  } catch { /* ignore */ }
  ctx = { groupId, token, source };
  logAction('page_opened', null, meta);

  const opened = Date.now();
  let visible = document.visibilityState === 'visible' ? Date.now() : 0;
  let activeMs = 0;
  let ended = false;
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      if (visible) activeMs += Date.now() - visible;
      visible = 0;
      if (!ended) {
        ended = true;
        logAction('visit_ended', null, { seconds: Math.round(activeMs / 1000), total_seconds: Math.round((Date.now() - opened) / 1000) });
      }
    } else if (!visible) {
      visible = Date.now();
      ended = false; // came back: the next hide ends this stretch
    }
  };
  document.addEventListener('click', onClick, true);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onVisibility);
  return () => {
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onVisibility);
    ctx = null;
  };
}

/** Logs `action` (once per visit per target) when at least 40% of the element (or 200px of it) is on screen for a second. */
export function useSeen<T extends Element>(action: string, target?: string | null) {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    const el = ref.current;
    const key = `${action}:${target ?? ''}`;
    if (!el || seenOnce.has(key) || typeof IntersectionObserver === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const io = new IntersectionObserver(([entry]) => {
      // Tall cards never fit on a phone screen: 200px showing counts too.
      if (entry.isIntersecting && (entry.intersectionRatio >= 0.4 || entry.intersectionRect.height >= 200)) {
        timer = setTimeout(() => {
          if (seenOnce.has(key)) return;
          seenOnce.add(key);
          logAction(action, target);
          io.disconnect();
        }, 1000);
      } else if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }, { threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.6, 0.8, 1] });
    io.observe(el);
    return () => { io.disconnect(); if (timer) clearTimeout(timer); };
  }, [action, target]);
  return ref;
}
