import { connectDB, Song } from '../../lib/db.js';
import { handleCORS } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (handleCORS(req, res)) return;
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  await connectDB();

  const limit = Math.min(parseInt(req.query.limit || '30', 10), 50);

  const songs = await Song.find({ trendingScore: { $gt: 0 } })
    .sort({ trendingScore: -1 })
    .limit(limit)
    .select('-embedding -__v')
    .lean();

  const formatted = songs.map((s) => ({
    id: s._id,
    title: s.title,
    channel: s.channel,
    thumbnail: s.thumbnail,
    duration: s.duration,
    views: s.views,
    tags: s.tags,
    trendingScore: s.trendingScore,
  }));

  return res.status(200).json({ songs: formatted });
}
