const { getSupabaseAdmin, getAuthenticatedUser } = require('../lib/supabaseServer');

const ALLOWED_RATINGS = new Set(['accurate', 'partial', 'incorrect', 'false_positive', 'missed_object']);

module.exports = async function handler(req, res) {
  const { user, error: authError } = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: authError || 'Unauthorized' });
  }

  const supabase = getSupabaseAdmin();

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('role, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile || !profile.is_active) {
    return res.status(403).json({ error: 'Profile inactive or missing' });
  }

  if (req.method === 'GET') {
    const runId = req.query?.run_id ? String(req.query.run_id).trim() : '';

    let query = supabase
      .from('detection_feedback')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (runId) {
      query = query.eq('run_id', runId);
    }

    if (profile.role !== 'admin') {
      query = query.eq('user_id', user.id);
    }

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ feedback: data });
  }

  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const runId = typeof body.run_id === 'string' ? body.run_id.trim() : '';
    const rating = typeof body.rating === 'string' ? body.rating.trim() : '';
    const notes = typeof body.notes === 'string' ? body.notes.trim() : null;
    const correctedLabel =
      typeof body.corrected_label === 'string' && body.corrected_label.trim()
        ? body.corrected_label.trim()
        : null;

    if (!runId) {
      return res.status(400).json({ error: 'run_id is required' });
    }
    if (!ALLOWED_RATINGS.has(rating)) {
      return res.status(400).json({ error: 'Invalid feedback rating' });
    }

    const { data: run, error: runError } = await supabase
      .from('detection_runs')
      .select('id, user_id')
      .eq('id', runId)
      .single();

    if (runError || !run) {
      return res.status(404).json({ error: 'Detection run not found' });
    }

    if (profile.role !== 'admin' && run.user_id !== user.id) {
      return res.status(403).json({ error: 'Cannot submit feedback for another user run' });
    }

    const { data, error } = await supabase
      .from('detection_feedback')
      .insert({
        run_id: runId,
        user_id: user.id,
        rating,
        corrected_label: correctedLabel,
        notes,
      })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ feedback: data });
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ error: 'Method not allowed' });
};
