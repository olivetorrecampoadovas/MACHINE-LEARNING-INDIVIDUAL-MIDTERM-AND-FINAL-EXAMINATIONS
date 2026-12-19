const { getSupabaseAdmin, getAuthenticatedUser } = require('../lib/supabaseServer');

const ALLOWED_SOURCES = new Set(['upload', 'batch', 'sample', 'camera_capture', 'live_scan']);

module.exports = async function handler(req, res) {
  const { user, error: authError } = await getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: authError || 'Unauthorized' });
  }

  const supabase = getSupabaseAdmin();

  if (req.method === 'GET') {
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role, is_active')
      .eq('id', user.id)
      .single();

    if (profileError || !profile || !profile.is_active) {
      return res.status(403).json({ error: 'Profile inactive or missing' });
    }

    let query = supabase
      .from('detection_runs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);

    if (profile.role !== 'admin') {
      query = query.eq('user_id', user.id);
    }

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ runs: data });
  }

  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const sourceType = body.source_type;
    const sourceName = typeof body.source_name === 'string' ? body.source_name.trim() : '';
    const confidenceThreshold = Number(body.confidence_threshold);

    if (!ALLOWED_SOURCES.has(sourceType)) {
      return res.status(400).json({ error: 'Invalid source_type' });
    }
    if (!sourceName) {
      return res.status(400).json({ error: 'source_name is required' });
    }
    if (Number.isNaN(confidenceThreshold) || confidenceThreshold < 0 || confidenceThreshold > 1) {
      return res.status(400).json({ error: 'confidence_threshold must be between 0 and 1' });
    }

    const boxes = Array.isArray(body.boxes) ? body.boxes : [];
    const objectCount = Number.isFinite(Number(body.object_count))
      ? Math.max(0, Math.floor(Number(body.object_count)))
      : boxes.length;
    const inferenceMs = Math.max(0, Number(body.inference_ms) || 0);
    const modelIds = Array.isArray(body.model_ids) ? body.model_ids.map(String) : [];
    const primaryModel = body.primary_model ? String(body.primary_model) : (modelIds[0] || null);
    const avgConfidence =
      body.avg_confidence === null || body.avg_confidence === undefined
        ? null
        : Number(body.avg_confidence);

    const { data, error } = await supabase
      .from('detection_runs')
      .insert({
        user_id: user.id,
        source_type: sourceType,
        source_name: sourceName,
        model_ids: modelIds,
        primary_model: primaryModel,
        confidence_threshold: confidenceThreshold,
        object_count: objectCount,
        inference_ms: inferenceMs,
        avg_confidence: avgConfidence,
        boxes,
        no_object_detected: objectCount === 0,
      })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ run: data });
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ error: 'Method not allowed' });
};
