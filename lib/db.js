import mongoose from 'mongoose';

const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
  throw new Error('Please define MONGODB_URI in .env');
}

// Singleton pattern for serverless (avoids new connection per invocation)
let cached = global._mongooseCache;
if (!cached) {
  cached = global._mongooseCache = { conn: null, promise: null };
}

export async function connectDB() {
  if (cached.conn) return cached.conn;

  if (!cached.promise) {
    cached.promise = mongoose.connect(MONGODB_URI, {
      bufferCommands: false,
      maxPoolSize: 10,
    }).then((m) => m);
  }

  cached.conn = await cached.promise;
  return cached.conn;
}

// ─── Schemas ──────────────────────────────────────────────────────────────────

const UserSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true },
  password: { type: String, required: true },
  name: { type: String, required: true },
  preferences: { type: Map, of: Number, default: {} },
  createdAt: { type: Date, default: Date.now },
});

const SongSchema = new mongoose.Schema({
  _id: String,           // videoId as primary key
  title: String,
  channel: String,
  thumbnail: String,
  duration: String,
  views: Number,
  tags: [String],
  publishedAt: Date,
  embedding: [Number],   // sentence-transformer vector (384-dim)
  trendingScore: { type: Number, default: 0 },
  recentGrowth: { type: Number, default: 0 },
  lastUpdated: { type: Date, default: Date.now },
});
SongSchema.index({ trendingScore: -1 });
SongSchema.index({ embedding: 1 }); // for vector search (Atlas)

const InteractionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  songId: { type: String, ref: 'Song', required: true },
  action: { type: String, enum: ['play', 'skip', 'like', 'complete'], required: true },
  duration: Number,       // seconds listened
  timestamp: { type: Date, default: Date.now },
});
InteractionSchema.index({ userId: 1, timestamp: -1 });
InteractionSchema.index({ songId: 1 });

const PlaylistSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true },
  description: String,
  songs: [{
    id: String,
    title: String,
    channel: String,
    thumbnail: String,
    duration: String,
    addedAt: { type: Date, default: Date.now },
  }],
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

const HistorySchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  songId: String,
  title: String,
  channel: String,
  thumbnail: String,
  duration: Number,
  completed: Boolean,
  playedAt: { type: Date, default: Date.now },
});
HistorySchema.index({ userId: 1, playedAt: -1 });

// Model guards (serverless hot-reload safe)
export const User = mongoose.models.User || mongoose.model('User', UserSchema);
export const Song = mongoose.models.Song || mongoose.model('Song', SongSchema);
export const Interaction = mongoose.models.Interaction || mongoose.model('Interaction', InteractionSchema);
export const Playlist = mongoose.models.Playlist || mongoose.model('Playlist', PlaylistSchema);
export const History = mongoose.models.History || mongoose.model('History', HistorySchema);
