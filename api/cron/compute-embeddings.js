import { connectDB, Song } from '../../lib/db.js';
import { batchEmbedSongs } from '../../lib/embeddings.js';

export default async function handler(req, res) {
  const cronSecret = req.headers['x-cron-secret'];
  if (cronSecret !== process.env.CRON_SECRET && process.env.NODE_ENV === 'production') {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  await connectDB();

  const log = [];
  const start = Date.now();

  try {
    // Find songs missing embeddings
    const songs = await Song.find({
      $or: [{ embedding: { $exists: false } }, { embedding: { $size: 0 } }],
    })
      .limit(500)
      .lean();

    log.push(`Found ${songs.length} songs missing embeddings`);

    if (!songs.length) {
      return res.status(200).json({ success: true, log: ['No songs need embedding updates'] });
    }

    const embeddings = await batchEmbedSongs(songs, 16);
    log.push(`Computed embeddings for ${embeddings.size} songs`);

    const ops = [];
    for (const [id, embedding] of embeddings.entries()) {
      ops.push({
        updateOne: {
          filter: { _id: id },
          update: { $set: { embedding } },
        },
      });
    }
    await Song.bulkWrite(ops);

    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    log.push(`Done in ${elapsed}s`);

    return res.status(200).json({ success: true, updated: ops.length, log });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, log });
  }
}
