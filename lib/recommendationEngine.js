/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  SOUNDWAVE RECOMMENDATION ENGINE  v2.0  (Spotify-style)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  Final Score = 0.35 * embedding_similarity
 *              + 0.25 * collaborative_filtering
 *              + 0.15 * trending_score
 *              + 0.10 * session_context
 *              + 0.10 * exploration_factor   (genre-aware, not random)
 *              + 0.05 * skip_suppression      (negative signal)
 *
 *  Key improvements over v1.0:
 *   - Temporal decay (14-day half-life) on user taste vector
 *   - Genre-aware epsilon-greedy exploration (replaces Math.random)
 *   - Skip suppression: songs skipped ≥2x are penalized
 */

import { Interaction, Song, History } from './db.js';

// ─── Math Helpers ─────────────────────────────────────────────────────────────

function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

function normalize(scores) {
  const max = Math.max(...Object.values(scores), 1e-9);
  const result = {};
  for (const [id, score] of Object.entries(scores)) {
    result[id] = score / max;
  }
  return result;
}

function clamp(val, min = 0, max = 1) {
  return Math.min(max, Math.max(min, val));
}

// Half-life decay: ln(2)/14 ≈ 0.0495 → interactions halve in importance every 14 days
const DECAY_LAMBDA = 0.0495;
const DAY_MS = 86400000;

// ─── (A) Build User Taste Vector ──────────────────────────────────────────────
// Weighted average of song embeddings based on interaction type + duration

async function buildUserVector(userId) {
  const interactions = await Interaction.find({ userId })
    .sort({ timestamp: -1 })
    .limit(200)
    .lean();

  if (!interactions.length) return null;

  const songIds = [...new Set(interactions.map((i) => i.songId))];
  const songs = await Song.find({ _id: { $in: songIds } }).lean();
  const songMap = Object.fromEntries(songs.map((s) => [s._id, s]));

  // Action weights
  const ACTION_WEIGHTS = { complete: 3.0, like: 2.5, play: 1.0, skip: -0.5 };

  const vectorSize = songs.find((s) => s.embedding?.length)?.embedding?.length || 384;
  const sumVector = new Array(vectorSize).fill(0);
  let totalWeight = 0;

  const now = Date.now();
  for (const interaction of interactions) {
    const song = songMap[interaction.songId];
    if (!song?.embedding?.length) continue;

    const baseWeight = ACTION_WEIGHTS[interaction.action] || 1;
    // Duration bonus: longer listens = stronger signal
    const durationBonus = interaction.duration ? Math.log1p(interaction.duration / 30) : 1;
    // Temporal decay: recent interactions matter far more (14-day half-life)
    const ageInDays = (now - new Date(interaction.timestamp).getTime()) / DAY_MS;
    const timeFactor = Math.exp(-DECAY_LAMBDA * ageInDays);
    const weight = Math.max(0, baseWeight * durationBonus * timeFactor);

    for (let i = 0; i < vectorSize; i++) {
      sumVector[i] += song.embedding[i] * weight;
    }
    totalWeight += Math.abs(weight);
  }

  if (totalWeight === 0) return null;
  return sumVector.map((v) => v / totalWeight);
}

// ─── (B) Embedding Similarity ─────────────────────────────────────────────────

async function computeEmbeddingSimilarity(userVector, candidateSongs) {
  const scores = {};
  for (const song of candidateSongs) {
    if (!song.embedding?.length) {
      scores[song._id] = 0;
    } else {
      scores[song._id] = clamp((cosineSimilarity(userVector, song.embedding) + 1) / 2);
    }
  }
  return scores;
}

// ─── (C) Collaborative Filtering ─────────────────────────────────────────────
// Find users with similar interaction patterns → recommend their liked songs

async function computeCollaborativeScores(userId, candidateSongIds) {
  const scores = Object.fromEntries(candidateSongIds.map((id) => [id, 0]));

  // Get current user's interactions
  const myInteractions = await Interaction.find({
    userId,
    action: { $in: ['like', 'complete'] },
  }).lean();
  const mySongSet = new Set(myInteractions.map((i) => i.songId));

  if (!mySongSet.size) return scores;

  // Find users who liked similar songs (jaccard similarity proxy)
  const similarUsers = await Interaction.aggregate([
    { $match: { userId: { $ne: userId }, action: { $in: ['like', 'complete'] } } },
    { $group: { _id: '$userId', songs: { $addToSet: '$songId' } } },
    {
      $project: {
        overlap: {
          $size: { $setIntersection: ['$songs', Array.from(mySongSet)] },
        },
        total: { $size: '$songs' },
      },
    },
    { $match: { overlap: { $gte: 2 } } },
    {
      $project: {
        jaccard: {
          $divide: [
            '$overlap',
            { $subtract: [{ $add: ['$total', mySongSet.size] }, '$overlap'] },
          ],
        },
      },
    },
    { $sort: { jaccard: -1 } },
    { $limit: 50 },
  ]);

  if (!similarUsers.length) return scores;

  const userIds = similarUsers.map((u) => u._id);
  const userWeightMap = Object.fromEntries(similarUsers.map((u) => [u._id.toString(), u.jaccard]));

  // Get those users' interactions on candidate songs
  const theirInteractions = await Interaction.find({
    userId: { $in: userIds },
    songId: { $in: candidateSongIds },
    action: { $in: ['like', 'complete', 'play'] },
  }).lean();

  const ACTION_W = { like: 1.0, complete: 0.8, play: 0.3 };
  for (const interaction of theirInteractions) {
    const weight = userWeightMap[interaction.userId.toString()] || 0;
    const actionW = ACTION_W[interaction.action] || 0;
    scores[interaction.songId] = (scores[interaction.songId] || 0) + weight * actionW;
  }

  return normalize(scores);
}

// ─── (D) Trending Score ───────────────────────────────────────────────────────
// Score = views * 0.5 + recent_growth * 0.3 + recency * 0.2

function computeTrendingScores(songs) {
  const scores = {};
  const now = Date.now();

  const maxViews = Math.max(...songs.map((s) => s.views || 0), 1);
  const maxGrowth = Math.max(...songs.map((s) => s.recentGrowth || 0), 1);

  for (const song of songs) {
    const viewsNorm = (song.views || 0) / maxViews;
    const growthNorm = (song.recentGrowth || 0) / maxGrowth;
    // Recency: songs published within last 7 days score higher
    const daysOld = (now - new Date(song.publishedAt).getTime()) / DAY_MS;
    const recency = Math.max(0, 1 - daysOld / 30);

    scores[song._id] = clamp(viewsNorm * 0.5 + growthNorm * 0.3 + recency * 0.2);
  }
  return scores;
}

// ─── (E) Session Context ──────────────────────────────────────────────────────
// Last 10 songs: detect mood cluster → boost similar songs

async function computeSessionScores(userId, candidateSongs) {
  const recentHistory = await History.find({ userId })
    .sort({ playedAt: -1 })
    .limit(10)
    .lean();

  if (!recentHistory.length) {
    return Object.fromEntries(candidateSongs.map((s) => [s._id, 0]));
  }

  const recentSongIds = recentHistory.map((h) => h.songId);
  const recentSongs = await Song.find({ _id: { $in: recentSongIds } }).lean();

  // Compute session centroid vector
  const vectorSize = candidateSongs.find((s) => s.embedding?.length)?.embedding?.length || 384;
  const centroid = new Array(vectorSize).fill(0);
  let count = 0;
  for (const s of recentSongs) {
    if (s.embedding?.length) {
      for (let i = 0; i < vectorSize; i++) centroid[i] += s.embedding[i];
      count++;
    }
  }
  if (!count) return Object.fromEntries(candidateSongs.map((s) => [s._id, 0]));
  const sessionVector = centroid.map((v) => v / count);

  const scores = {};
  for (const song of candidateSongs) {
    scores[song._id] = song.embedding?.length
      ? clamp((cosineSimilarity(sessionVector, song.embedding) + 1) / 2)
      : 0;
  }
  return scores;
}

// ─── (F) Genre-Aware Exploration ──────────────────────────────────────────────
// Epsilon-greedy: boost songs from under-explored genres/channels
// Spotify-style serendipity without pure randomness

async function computeExplorationScores(userId, candidateSongs) {
  const scores = {};

  // Count user's interactions by channel (proxy for genre)
  const channelCounts = await Interaction.aggregate([
    { $match: { userId, action: { $in: ['play', 'like', 'complete'] } } },
    {
      $lookup: {
        from: 'songs',
        localField: 'songId',
        foreignField: '_id',
        as: 'song',
      },
    },
    { $unwind: '$song' },
    { $group: { _id: '$song.channel', count: { $sum: 1 } } },
  ]);

  const channelMap = Object.fromEntries(channelCounts.map((c) => [c._id, c.count]));
  const maxCount = Math.max(...Object.values(channelMap), 1);

  for (const song of candidateSongs) {
    const channelExposure = (channelMap[song.channel] || 0) / maxCount;
    // Inverse exposure: under-explored channels get higher exploration score
    const novelty = 1 - channelExposure;
    // Small random jitter (5%) for tie-breaking, not the main signal
    const jitter = Math.random() * 0.05;
    scores[song._id] = clamp(novelty * 0.95 + jitter);
  }
  return scores;
}

// ─── (G) Skip Suppression ─────────────────────────────────────────────────────
// Songs skipped ≥2x get penalized (multiplier < 1.0)

async function computeSkipPenalties(userId, candidateSongIds) {
  const penalties = {};

  const skips = await Interaction.aggregate([
    { $match: { userId, action: 'skip', songId: { $in: candidateSongIds } } },
    { $group: { _id: '$songId', count: { $sum: 1 } } },
    { $match: { count: { $gte: 2 } } },
  ]);

  // Default: no penalty (1.0). Each skip beyond 1 reduces by 0.3
  for (const id of candidateSongIds) {
    penalties[id] = 1.0;
  }
  for (const skip of skips) {
    penalties[skip._id] = clamp(1 - skip.count * 0.3, 0, 1);
  }
  return penalties;
}

// ─── Master Recommendation Function ──────────────────────────────────────────

export async function getRecommendations(userId, page = 1, limit = 20) {
  const skipCount = (page - 1) * limit;

  // 1. Fetch candidate pool (trending + recently added)
  const candidates = await Song.find({ embedding: { $exists: true, $not: { $size: 0 } } })
    .sort({ trendingScore: -1, lastUpdated: -1 })
    .limit(200)
    .lean();

  if (!candidates.length) {
    return { songs: [], nextPage: null };
  }

  const candidateIds = candidates.map((s) => s._id);

  // 2. Get already played songs to exclude
  const played = await History.find({ userId }).distinct('songId');
  const playedSet = new Set(played);

  // 3. Filter out recently played (unless pool is small)
  let pool = candidates.filter((s) => !playedSet.has(s._id));
  if (pool.length < 20) pool = candidates; // fallback

  const poolIds = pool.map((s) => s._id);

  // 4. Build user vector
  const userVector = await buildUserVector(userId);

  // 5. Compute all signal scores in parallel (including new exploration + skip penalties)
  const [embScores, collab, session, exploration, skipPenalties] = await Promise.all([
    userVector
      ? computeEmbeddingSimilarity(userVector, pool)
      : Promise.resolve(Object.fromEntries(pool.map((s) => [s._id, 0]))),
    computeCollaborativeScores(userId, candidateIds),
    computeSessionScores(userId, pool),
    computeExplorationScores(userId, pool),
    computeSkipPenalties(userId, poolIds),
  ]);

  const trending = computeTrendingScores(pool);

  // 6. Final weighted score (v2.0 weights)
  const WEIGHTS = {
    embedding: 0.35,
    collaborative: 0.25,
    trending: 0.15,
    session: 0.10,
    exploration: 0.10,
  };

  const finalScores = pool.map((song) => {
    const id = song._id;
    const rawScore =
      WEIGHTS.embedding * (embScores[id] || 0) +
      WEIGHTS.collaborative * (collab[id] || 0) +
      WEIGHTS.trending * (trending[id] || 0) +
      WEIGHTS.session * (session[id] || 0) +
      WEIGHTS.exploration * (exploration[id] || 0);
    // Apply skip suppression as a multiplier (0.0–1.0)
    const score = rawScore * (skipPenalties[id] ?? 1.0);
    return { song, score };
  });

  // 7. Sort by final score
  finalScores.sort((a, b) => b.score - a.score);

  // 8. Paginate
  const paginated = finalScores.slice(skipCount, skipCount + limit);
  const hasMore = finalScores.length > skipCount + limit;

  return {
    songs: paginated.map(({ song }) => ({
      id: song._id,
      title: song.title,
      channel: song.channel,
      thumbnail: song.thumbnail,
      duration: song.duration,
      views: song.views,
      tags: song.tags,
    })),
    nextPage: hasMore ? page + 1 : null,
    debug: {
      poolSize: pool.length,
      hasUserVector: !!userVector,
      page,
    },
  };
}

// ─── Trending Computation ─────────────────────────────────────────────────────

export async function computeTrendingScoresForDB() {
  const songs = await Song.find({}).lean();
  const now = Date.now();

  for (const song of songs) {
    const viewsNorm = Math.log1p(song.views || 0) / 25; // log scale
    // recent_growth: plays in last 24h
    const recentPlays = await Interaction.countDocuments({
      songId: song._id,
      timestamp: { $gte: new Date(now - DAY_MS) },
    });
    const growthNorm = Math.log1p(recentPlays) / 10;
    const daysOld = (now - new Date(song.publishedAt).getTime()) / DAY_MS;
    const recency = Math.max(0, 1 - daysOld / 30);

    const trendingScore = viewsNorm * 0.5 + growthNorm * 0.3 + recency * 0.2;
    await Song.updateOne({ _id: song._id }, { trendingScore, recentGrowth: recentPlays });
  }
}
