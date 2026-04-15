import { connectDB, Playlist } from '../lib/db.js';
import { authMiddleware, handleCORS } from '../lib/auth.js';

export default async function handler(req, res) {
  if (handleCORS(req, res)) return;

  const { user, error } = authMiddleware(req);
  if (error) return res.status(401).json({ error });

  await connectDB();

  if (req.method === 'GET') {
    const playlists = await Playlist.find({ userId: user.id })
      .select('-__v')
      .sort({ updatedAt: -1 })
      .lean();

    return res.status(200).json({
      playlists: playlists.map((p) => ({
        ...p,
        id: p._id,
        songCount: p.songs?.length || 0,
        coverImage: p.songs?.[0]?.thumbnail || null,
      })),
    });
  }

  if (req.method === 'POST') {
    const { name, description } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Playlist name is required' });

    const playlist = await Playlist.create({
      userId: user.id,
      name: name.trim(),
      description: description?.trim() || '',
      songs: [],
    });

    return res.status(201).json({ playlist: { ...playlist.toObject(), id: playlist._id } });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
