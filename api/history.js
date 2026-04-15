import { connectDB, History, Song } from '../lib/db.js';
import { authMiddleware, handleCORS } from '../lib/auth.js';

export default async function handler(req, res) {
  if (handleCORS(req, res)) return;

  const { user, error } = authMiddleware(req);
  if (error) return res.status(401).json({ error });

  await connectDB();

  if (req.method === 'GET') {
    const limit = Math.min(parseInt(req.query.limit || '50', 10), 100);

    const history = await History.find({ userId: user.id })
      .sort({ playedAt: -1 })
      .limit(limit)
      .lean();

    // Get full song data for thumbnails etc.
    const songIds = [...new Set(history.map((h) => h.songId))];
    const songs = await Song.find({ _id: { $in: songIds } }).select('-embedding -__v').lean();
    const songMap = Object.fromEntries(songs.map((s) => [s._id, s]));

    const formatted = history.map((h) => {
      const song = songMap[h.songId];
      return {
        id: h.songId,
        title: song?.title || h.title || 'Unknown',
        channel: song?.channel || h.channel || '',
        thumbnail: song?.thumbnail || h.thumbnail || '',
        duration: h.duration,
        completed: h.completed,
        playedAt: h.playedAt,
      };
    });

    // De-duplicate (keep most recent play per song)
    const seen = new Set();
    const deduped = formatted.filter((s) => {
      if (seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });

    return res.status(200).json({ songs: deduped });
  }

  if (req.method === 'POST') {
    const { songId, duration, completed } = req.body;
    if (!songId) return res.status(400).json({ error: 'songId is required' });

    // Get song metadata for denormalized storage
    const song = await Song.findById(songId).lean();

    await History.create({
      userId: user.id,
      songId,
      title: song?.title || '',
      channel: song?.channel || '',
      thumbnail: song?.thumbnail || '',
      duration: duration || 0,
      completed: !!completed,
    });

    return res.status(201).json({ ok: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
