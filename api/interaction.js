import { connectDB, Interaction } from '../lib/db.js';
import { authMiddleware, handleCORS } from '../lib/auth.js';

export default async function handler(req, res) {
  if (handleCORS(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { user, error } = authMiddleware(req);
  if (error) return res.status(401).json({ error });

  await connectDB();

  const { songId, action, duration } = req.body;

  if (!songId || !action) {
    return res.status(400).json({ error: 'songId and action required' });
  }

  const VALID_ACTIONS = ['play', 'skip', 'like', 'complete'];
  if (!VALID_ACTIONS.includes(action)) {
    return res.status(400).json({ error: `action must be one of: ${VALID_ACTIONS.join(', ')}` });
  }

  await Interaction.create({
    userId: user.id,
    songId,
    action,
    duration: duration ? parseInt(duration, 10) : undefined,
  });

  return res.status(201).json({ ok: true });
}
