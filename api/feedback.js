const { getSupabaseAdmin, getAuthenticatedUser } = require('../lib/supabaseServer');

const ALLOWED_FEEDBACK_TYPES = new Set([
  'false_positive',
  'false_negative',
  'wrong_label',
  'bad_box',
]);

const ALLOWED_STATUSES = new Set(['open', 'reviewed', 'resolved']);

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
    const runId = String(req.query?.detection_run_id || req.query?.run_id || '').trim();
    const statusFilter = String(req.query?.status || '').trim();

    let query = supabase
      .from('detection_feedback')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (runId) {
      query = query.eq('detection_run_id', runId);
    }
    if (ALLOWED_STATUSES.has(statusFilter)) {
      query = query.eq('status', statusFilter);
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
    const detectionRunId = String(body.detection_run_id || body.run_id || '').trim();
    const feedbackType = typeof body.feedback_type === 'string' ? body.feedback_type.trim() : '';
    const expectedLabel =
      typeof body.expected_label === 'string' && body.expected_label.trim()
        ? body.expected_label.trim()
        : null;
    const notes =
      typeof body.notes === 'string' && body.notes.trim()
        ? body.notes.trim()
        : null;

    if (!detectionRunId) {
      return res.status(400).json({ error: 'detection_run_id is required' });
    }
    if (!ALLOWED_FEEDBACK_TYPES.has(feedbackType)) {
      return res.status(400).json({ error: 'Invalid feedback_type' });
    }

    const { data: run, error: runError } = await supabase
      .from('detection_runs')
      .select('id, user_id')
      .eq('id', detectionRunId)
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
        detection_run_id: detectionRunId,
        user_id: user.id,
        feedback_type: feedbackType,
        expected_label: expectedLabel,
        notes,
      })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ feedback: data });
  }

  if (req.method === 'PATCH') {
    if (profile.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const status = typeof body.status === 'string' ? body.status.trim() : '';

    if (!id || !ALLOWED_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Valid id and status are required' });
    }

    const { data, error } = await supabase
      .from('detection_feedback')
      .update({ status })
      .eq('id', id)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ feedback: data });
  }

  res.setHeader('Allow', 'GET, POST, PATCH');
  return res.status(405).json({ error: 'Method not allowed' });
};
