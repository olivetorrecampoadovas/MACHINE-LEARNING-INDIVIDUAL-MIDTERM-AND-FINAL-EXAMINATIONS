import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = 'https://yghswvvylslirtyjtvva.supabase.co';
const SUPABASE_ANON_KEY = 'YOUR_SUPABASE_ANON_KEY';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export async function requireSession() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.href = `./auth.html?next=${next}`;
    return null;
  }
  return session;
}

export async function apiFetch(path, { method = 'GET', body } = {}) {
  const session = await requireSession();
  if (!session) return null;

  const headers = { Authorization: `Bearer ${session.access_token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401) {
    window.location.href = './auth.html';
    return null;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
