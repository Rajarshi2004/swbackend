import { connectDB } from '../lib/db.js';
import { getRecommendations } from '../lib/recommendationEngine.js';
import { authMiddleware, handleCORS } from '../lib/auth.js';

export default async function handler(req, res) {
  if (handleCORS(req, res)) return;
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  await connectDB();

  // Auth is optional — guests get trending-only recommendations
  const { user } = authMiddleware(req);
  const userId = user?.id || req.query.userId || 'guest';
  const page = parseInt(req.query.page || '1', 10);

  try {
    const result = await getRecommendations(userId, page);
    return res.status(200).json(result);
  } catch (err) {
    console.error('Recommendations error:', err);
    return res.status(500).json({ error: 'Failed to generate recommendations' });
  }
}
