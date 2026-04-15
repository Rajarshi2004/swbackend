import { connectDB, Song } from '../../lib/db.js';
import { fetchTrendingMusic } from '../../lib/youtube.js';
import { batchEmbedSongs } from '../../lib/embeddings.js';
import { computeTrendingScoresForDB } from '../../lib/recommendationEngine.js';

export default async function handler(req, res) {
  // Protect cron endpoint
  const cronSecret = req.headers['x-cron-secret'];
  if (cronSecret !== process.env.CRON_SECRET && process.env.NODE_ENV === 'production') {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  await connectDB();

  const log = [];
  const startTime = Date.now();

  try {
    log.push('🎵 Fetching trending music from YouTube...');

    // Fetch from multiple regions for diversity
    const regions = ['US', 'IN', 'GB'];
    const allSongs = [];

    for (const region of regions) {
      try {
        const songs = await fetchTrendingMusic(region, 25);
        allSongs.push(...songs);
        log.push(`  ✓ ${region}: ${songs.length} songs`);
      } catch (err) {
        log.push(`  ✗ ${region}: ${err.message}`);
      }
    }

    // De-duplicate by videoId
    const uniqueSongs = Object.values(
      Object.fromEntries(allSongs.map((s) => [s.id, s]))
    );
    log.push(`📊 Unique songs after dedup: ${uniqueSongs.length}`);

    // Find which songs are new (need embeddings)
    const existingIds = new Set(
      (await Song.find({ _id: { $in: uniqueSongs.map((s) => s.id) } }).select('_id embedding').lean())
        .filter((s) => s.embedding?.length > 0)
        .map((s) => s._id)
    );

    const newSongs = uniqueSongs.filter((s) => !existingIds.has(s.id));
    log.push(`🆕 New songs needing embeddings: ${newSongs.length}`);

    // Upsert all songs first (without embeddings)
    await Song.bulkWrite(
      uniqueSongs.map((song) => ({
        updateOne: {
          filter: { _id: song.id },
          update: {
            $set: {
              title: song.title,
              channel: song.channel,
              thumbnail: song.thumbnail,
              duration: song.duration,
              views: song.views,
              tags: song.tags || [],
              publishedAt: song.publishedAt ? new Date(song.publishedAt) : new Date(),
              lastUpdated: new Date(),
            },
            $setOnInsert: { _id: song.id },
          },
          upsert: true,
        },
      }))
    );
    log.push(`✅ Upserted ${uniqueSongs.length} songs to DB`);

    // Generate embeddings for new songs
    if (newSongs.length > 0) {
      log.push(`🤖 Computing embeddings for ${newSongs.length} songs...`);
      const embeddings = await batchEmbedSongs(newSongs, 8);

      const embeddingOps = [];
      for (const [id, embedding] of embeddings.entries()) {
        embeddingOps.push({
          updateOne: {
            filter: { _id: id },
            update: { $set: { embedding } },
          },
        });
      }
      if (embeddingOps.length) {
        await Song.bulkWrite(embeddingOps);
      }
      log.push(`✅ Embeddings computed for ${embeddingOps.length} songs`);
    }

    // Recompute trending scores for all songs
    log.push('📈 Recomputing trending scores...');
    await computeTrendingScoresForDB();
    log.push('✅ Trending scores updated');

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    log.push(`\n⏱️ Total time: ${elapsed}s`);

    return res.status(200).json({
      success: true,
      log,
      stats: {
        totalSongs: uniqueSongs.length,
        newSongs: newSongs.length,
        elapsed: `${elapsed}s`,
      },
    });
  } catch (err) {
    log.push(`❌ Error: ${err.message}`);
    console.error('Cron error:', err);
    return res.status(500).json({ success: false, error: err.message, log });
  }
}
