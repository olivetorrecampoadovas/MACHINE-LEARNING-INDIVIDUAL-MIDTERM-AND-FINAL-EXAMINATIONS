import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = 'https://yghswvvylslirtyjtvva.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_P19LTSQs4yI1IBWmhzTkYQ_uSwFOIxB';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

function redirectToAuth() {
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.href = `./auth.html?next=${next}`;
}

export async function requireSession() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    redirectToAuth();
    return null;
  }
  return session;
}

export async function apiFetch(path, { method = 'GET', body } = {}) {
  const session = await requireSession();
  if (!session) return null;

  const isStringBody = typeof body === 'string';
  const headers = { Authorization: `Bearer ${session.access_token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? (isStringBody ? body : JSON.stringify(body)) : undefined,
  });

  if (res.status === 401) {
    redirectToAuth();
    return null;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}