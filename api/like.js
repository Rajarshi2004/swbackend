import { connectDB, Interaction, Song } from '../lib/db.js';
import { authMiddleware, handleCORS } from '../lib/auth.js';

export default async function handler(req, res) {
  if (handleCORS(req, res)) return;

  const { user, error } = authMiddleware(req);
  if (error) return res.status(401).json({ error });

  await connectDB();

  if (req.method === 'GET') {
    // Get all liked songs
    const likes = await Interaction.find({ userId: user.id, action: 'like' })
      .sort({ timestamp: -1 })
      .lean();

    const songIds = likes.map((l) => l.songId);
    const songs = await Song.find({ _id: { $in: songIds } }).select('-embedding -__v').lean();
    const songMap = Object.fromEntries(songs.map((s) => [s._id, s]));

    const formatted = likes
      .map((l) => {
        const s = songMap[l.songId];
        if (!s) return null;
        return {
          id: s._id,
          title: s.title,
          channel: s.channel,
          thumbnail: s.thumbnail,
          duration: s.duration,
          likedAt: l.timestamp,
        };
      })
      .filter(Boolean);

    return res.status(200).json({ songs: formatted });
  }

  if (req.method === 'POST') {
    const { songId } = req.body;
    if (!songId) return res.status(400).json({ error: 'songId is required' });

    // Toggle: check if already liked
    const existing = await Interaction.findOne({
      userId: user.id,
      songId,
      action: 'like',
    });

    if (existing) {
      await existing.deleteOne();
      return res.status(200).json({ liked: false, songId });
    } else {
      await Interaction.create({ userId: user.id, songId, action: 'like' });
      return res.status(200).json({ liked: true, songId });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
