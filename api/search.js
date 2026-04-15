import { connectDB, Song } from '../lib/db.js';
import { searchYouTube } from '../lib/youtube.js';
import { batchEmbedSongs } from '../lib/embeddings.js';
import { handleCORS } from '../lib/auth.js';

export default async function handler(req, res) {
  if (handleCORS(req, res)) return;
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const { q, pageToken } = req.query;
  if (!q || q.trim().length < 1) {
    return res.status(400).json({ error: 'Query parameter q is required' });
  }

  await connectDB();

  try {
    // 1. Search YouTube
    const { songs, nextPageToken } = await searchYouTube(q.trim(), 20, pageToken || null);

    if (!songs.length) {
      return res.status(200).json({ songs: [], nextPageToken: null });
    }

    // 2. Upsert songs in DB (store metadata for recommendation engine)
    const existingIds = new Set(
      (await Song.find({ _id: { $in: songs.map((s) => s.id) } }).select('_id').lean())
        .map((s) => s._id)
    );

    const newSongs = songs.filter((s) => !existingIds.has(s.id));

    if (newSongs.length > 0) {
      // 3. Generate embeddings for new songs (async, don't block response)
      embedAndSaveSongs(newSongs).catch(console.error);

      // Save without embeddings first (instant)
      await Song.insertMany(
        newSongs.map((s) => ({
          _id: s.id,
          title: s.title,
          channel: s.channel,
          thumbnail: s.thumbnail,
          duration: s.duration,
          views: s.views,
          tags: s.tags,
          publishedAt: s.publishedAt ? new Date(s.publishedAt) : new Date(),
        })),
        { ordered: false }
      ).catch(() => {}); // ignore duplicate key errors
    }

    return res.status(200).json({
      songs: songs.map((s) => ({
        id: s.id,
        title: s.title,
        channel: s.channel,
        thumbnail: s.thumbnail,
        duration: s.duration,
        views: s.views,
        tags: s.tags,
      })),
      nextPageToken,
    });
  } catch (err) {
    console.error('Search error:', err.message);
    return res.status(500).json({ error: 'Search failed', detail: err.message });
  }
}

// Run embedding generation asynchronously after response is sent
async function embedAndSaveSongs(songs) {
  try {
    const embeddings = await batchEmbedSongs(songs);
    const ops = [];
    for (const [id, embedding] of embeddings.entries()) {
      ops.push({
        updateOne: {
          filter: { _id: id },
          update: { $set: { embedding } },
        },
      });
    }
    if (ops.length) {
      const { Song: SongModel } = await import('../lib/db.js');
      await SongModel.bulkWrite(ops);
    }
  } catch (err) {
    console.error('Embedding error:', err.message);
  }
}
