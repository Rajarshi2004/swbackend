/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  EMBEDDING PIPELINE
 *  Converts song title + channel + tags → 384-dim float vector
 *  Uses: all-MiniLM-L6-v2 (runs in Node.js via @xenova/transformers)
 * ═══════════════════════════════════════════════════════════════════════════
 */

let pipeline = null;
let pipelineLoading = false;
let pipelineReady = false;

// Lazy-load the pipeline (heavy, load once per serverless instance)
async function getPipeline() {
  if (pipelineReady && pipeline) return pipeline;
  if (pipelineLoading) {
    // Wait for the in-progress load
    while (pipelineLoading) {
      await new Promise((r) => setTimeout(r, 100));
    }
    return pipeline;
  }

  pipelineLoading = true;
  try {
    const { pipeline: createPipeline, env } = await import('@xenova/transformers');
    // Use local cache in /tmp for serverless
    env.cacheDir = '/tmp/transformers-cache';
    env.localModelPath = '/tmp/transformers-cache';

    pipeline = await createPipeline(
      'feature-extraction',
      'Xenova/all-MiniLM-L6-v2',
      { quantized: true }  // smaller model for serverless
    );
    pipelineReady = true;
  } finally {
    pipelineLoading = false;
  }
  return pipeline;
}

/**
 * Build a rich text representation of a song for embedding.
 * Enriched with genre inference + mood keywords for Spotify-like semantic depth.
 */
function buildSongText(song) {
  const parts = [
    song.title,
    `by ${song.channel}`,
  ];
  if (song.tags?.length) {
    parts.push(`tags: ${song.tags.slice(0, 8).join(', ')}`);
  }
  if (song.description) {
    parts.push(song.description.slice(0, 200));
  }

  // Genre inference from title + tags (helps embeddings cluster by genre)
  const combined = `${song.title} ${(song.tags || []).join(' ')}`.toLowerCase();
  const genreHints = [];
  const GENRE_KEYWORDS = {
    'hip hop': ['rap', 'hip hop', 'trap', 'drill', 'freestyle', 'bars'],
    'pop': ['pop', 'chart', 'radio hit', 'catchy'],
    'rock': ['rock', 'metal', 'punk', 'grunge', 'guitar'],
    'electronic': ['edm', 'electronic', 'house', 'techno', 'dubstep', 'bass', 'trance'],
    'r&b soul': ['r&b', 'rnb', 'soul', 'smooth', 'groove'],
    'classical': ['classical', 'orchestra', 'symphony', 'piano', 'violin'],
    'jazz': ['jazz', 'swing', 'bebop', 'blues'],
    'country': ['country', 'folk', 'bluegrass', 'acoustic'],
    'latin': ['reggaeton', 'latin', 'salsa', 'bachata', 'cumbia'],
    'bollywood': ['bollywood', 'hindi', 'desi', 'punjabi', 'telugu', 'tamil'],
    'k-pop': ['kpop', 'k-pop', 'korean'],
    'lo-fi': ['lofi', 'lo-fi', 'chill beats', 'study'],
  };
  for (const [genre, keywords] of Object.entries(GENRE_KEYWORDS)) {
    if (keywords.some((kw) => combined.includes(kw))) {
      genreHints.push(genre);
    }
  }
  if (genreHints.length) {
    parts.push(`genre: ${genreHints.join(', ')}`);
  }

  // Mood inference (helps session-based recommendations)
  const MOOD_KEYWORDS = {
    'energetic upbeat': ['hype', 'party', 'dance', 'energy', 'pump', 'workout'],
    'chill relaxing': ['chill', 'relax', 'calm', 'peaceful', 'ambient', 'sleep', 'lofi'],
    'sad emotional': ['sad', 'heartbreak', 'emotional', 'cry', 'pain', 'miss you'],
    'romantic love': ['love', 'romance', 'romantic', 'valentine', 'baby'],
    'aggressive intense': ['rage', 'angry', 'hard', 'intense', 'aggressive', 'war'],
  };
  const moodHints = [];
  for (const [mood, keywords] of Object.entries(MOOD_KEYWORDS)) {
    if (keywords.some((kw) => combined.includes(kw))) {
      moodHints.push(mood);
    }
  }
  if (moodHints.length) {
    parts.push(`mood: ${moodHints.join(', ')}`);
  }

  return parts.join('. ');
}

/**
 * Generate embedding for a single song
 * Returns: number[] of length 384
 */
export async function embedSong(song) {
  const text = buildSongText(song);
  return embedText(text);
}

/**
 * Generate embedding for raw text
 */
export async function embedText(text) {
  const extractor = await getPipeline();
  const output = await extractor(text, { pooling: 'mean', normalize: true });
  // Convert Float32Array to plain array
  return Array.from(output.data);
}

/**
 * Batch embed multiple songs
 * Returns: Map<songId, embedding>
 */
export async function batchEmbedSongs(songs, batchSize = 16) {
  const results = new Map();
  const extractor = await getPipeline();

  for (let i = 0; i < songs.length; i += batchSize) {
    const batch = songs.slice(i, i + batchSize);
    const texts = batch.map(buildSongText);

    const outputs = await extractor(texts, { pooling: 'mean', normalize: true });

    // Each output.data has batchSize * 384 values
    const dims = outputs.dims; // [batchSize, 384]
    const data = outputs.data;

    for (let j = 0; j < batch.length; j++) {
      const start = j * dims[1];
      const end = start + dims[1];
      results.set(batch[j]._id, Array.from(data.slice(start, end)));
    }

    console.log(`Embedded batch ${i / batchSize + 1}/${Math.ceil(songs.length / batchSize)}`);
  }

  return results;
}

/**
 * Compute user taste embedding from their interaction history
 * Used for real-time similarity matching
 */
export async function embedUserQuery(queryText) {
  return embedText(queryText);
}
