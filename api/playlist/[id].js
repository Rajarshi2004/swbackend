import { connectDB, Playlist } from '../../lib/db.js';
import { authMiddleware, handleCORS } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (handleCORS(req, res)) return;

  const { user, error } = authMiddleware(req);
  if (error) return res.status(401).json({ error });

  const { id } = req.query;
  await connectDB();

  const playlist = await Playlist.findOne({ _id: id, userId: user.id });
  if (!playlist) return res.status(404).json({ error: 'Playlist not found' });

  if (req.method === 'GET') {
    return res.status(200).json({
      playlist: {
        id: playlist._id,
        name: playlist.name,
        description: playlist.description,
        songs: playlist.songs,
        songCount: playlist.songs.length,
        coverImage: playlist.songs[0]?.thumbnail || null,
        createdAt: playlist.createdAt,
      },
    });
  }

  if (req.method === 'DELETE') {
    // Check if it's a song removal or playlist deletion
    const songId = req.query.songId;
    if (songId) {
      playlist.songs = playlist.songs.filter((s) => s.id !== songId);
      playlist.updatedAt = new Date();
      await playlist.save();
      return res.status(200).json({ ok: true });
    }
    await playlist.deleteOne();
    return res.status(200).json({ ok: true });
  }

  if (req.method === 'POST') {
    // Add song to playlist
    const { song } = req.body;
    if (!song?.id) return res.status(400).json({ error: 'Song is required' });

    const alreadyIn = playlist.songs.some((s) => s.id === song.id);
    if (alreadyIn) return res.status(200).json({ ok: true, message: 'Already in playlist' });

    playlist.songs.push({
      id: song.id,
      title: song.title,
      channel: song.channel,
      thumbnail: song.thumbnail,
      duration: song.duration || '',
    });
    playlist.updatedAt = new Date();
    await playlist.save();

    return res.status(200).json({ ok: true, songCount: playlist.songs.length });
  }

  if (req.method === 'PUT') {
    // Update playlist metadata
    const { name, description } = req.body;
    if (name) playlist.name = name.trim();
    if (description !== undefined) playlist.description = description.trim();
    playlist.updatedAt = new Date();
    await playlist.save();
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
