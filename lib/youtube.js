import axios from 'axios';

const YT_API_KEY = process.env.YOUTUBE_API_KEY;
const YT_BASE = 'https://www.googleapis.com/youtube/v3';

const ytClient = axios.create({ baseURL: YT_BASE, timeout: 10000 });

/**
 * Search YouTube for music videos
 * Returns normalized song objects
 */
export async function searchYouTube(query, maxResults = 20, pageToken = null) {
  const params = {
    part: 'snippet',
    q: `${query} music`,
    type: 'video',
    videoCategoryId: '10', // Music category
    maxResults,
    key: YT_API_KEY,
    safeSearch: 'moderate',
    relevanceLanguage: 'en',
    fields: 'nextPageToken,items(id/videoId,snippet(title,channelTitle,thumbnails,publishedAt,tags))',
  };

  if (pageToken) params.pageToken = pageToken;

  const { data } = await ytClient.get('/search', { params });

  const videoIds = data.items.map((item) => item.id.videoId).join(',');
  const stats = await getVideoStats(videoIds);

  return {
    songs: data.items.map((item) => {
      const id = item.id.videoId;
      const stat = stats[id] || {};
      return {
        id,
        title: item.snippet.title,
        channel: item.snippet.channelTitle,
        thumbnail:
          item.snippet.thumbnails?.high?.url ||
          item.snippet.thumbnails?.medium?.url ||
          `https://img.youtube.com/vi/${id}/hqdefault.jpg`,
        publishedAt: item.snippet.publishedAt,
        tags: item.snippet.tags?.slice(0, 10) || [],
        views: parseInt(stat.viewCount || '0', 10),
        duration: stat.duration || '',
      };
    }),
    nextPageToken: data.nextPageToken || null,
  };
}

/**
 * Fetch statistics for multiple video IDs
 */
export async function getVideoStats(videoIds) {
  if (!videoIds) return {};
  const { data } = await ytClient.get('/videos', {
    params: {
      part: 'statistics,contentDetails',
      id: videoIds,
      key: YT_API_KEY,
      fields: 'items(id,statistics/viewCount,contentDetails/duration)',
    },
  });

  return Object.fromEntries(
    data.items.map((item) => [
      item.id,
      {
        viewCount: item.statistics?.viewCount || '0',
        duration: formatISO8601Duration(item.contentDetails?.duration || ''),
      },
    ])
  );
}

/**
 * Fetch trending music videos
 */
export async function fetchTrendingMusic(regionCode = 'US', maxResults = 50) {
  const { data } = await ytClient.get('/videos', {
    params: {
      part: 'snippet,statistics,contentDetails',
      chart: 'mostPopular',
      videoCategoryId: '10',
      regionCode,
      maxResults,
      key: YT_API_KEY,
      fields: 'items(id,snippet(title,channelTitle,thumbnails,publishedAt,tags),statistics/viewCount,contentDetails/duration)',
    },
  });

  return data.items.map((item) => ({
    id: item.id,
    title: item.snippet.title,
    channel: item.snippet.channelTitle,
    thumbnail:
      item.snippet.thumbnails?.high?.url ||
      `https://img.youtube.com/vi/${item.id}/hqdefault.jpg`,
    publishedAt: item.snippet.publishedAt,
    tags: item.snippet.tags?.slice(0, 10) || [],
    views: parseInt(item.statistics?.viewCount || '0', 10),
    duration: formatISO8601Duration(item.contentDetails?.duration || ''),
  }));
}

/**
 * Convert ISO 8601 duration (PT4M30S) → "4:30"
 */
function formatISO8601Duration(iso) {
  const match = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return '';
  const h = parseInt(match[1] || '0');
  const m = parseInt(match[2] || '0');
  const s = parseInt(match[3] || '0');
  if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
