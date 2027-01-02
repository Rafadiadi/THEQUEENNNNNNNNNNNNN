import type { MusicTrack } from './types';

export const MUSIC_STORAGE_KEY = 'crescendo-music-v1';

export const DEFAULT_TRACKS: MusicTrack[] = [
  { id: 'yt-lofi-study', title: 'Lofi Beats Fokus Catur', kind: 'youtube', videoId: 'jfKfPfyJRdk', listId: null },
  { id: 'yt-classical', title: 'Piano Klasik Tenang', kind: 'youtube', videoId: '4Tr0otuiQuU', listId: null },
];

export interface ParsedYouTube {
  videoId: string | null;
  listId: string | null;
}

export function parseYouTubeInput(raw: string): ParsedYouTube | null {
  const input = String(raw || '').trim();
  if (!input) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(input)) {
    return { videoId: input, listId: null };
  }
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  if (!['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'youtube-nocookie.com'].includes(host)) {
    return null;
  }
  const listId = url.searchParams.get('list');
  let videoId = url.searchParams.get('v');
  if (!videoId && host === 'youtu.be') {
    videoId = url.pathname.split('/').filter(Boolean)[0] || null;
  }
  if (!videoId) {
    const parts = url.pathname.split('/').filter(Boolean);
    if (['embed', 'shorts', 'live'].includes(parts[0]) && parts[1]) videoId = parts[1];
  }
  if (videoId && !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) videoId = null;
  const cleanList = listId && /^[a-zA-Z0-9_-]{10,}$/.test(listId) ? listId : null;
  if (!videoId && !cleanList) return null;
  return { videoId, listId: cleanList };
}

export function buildYouTubeEmbedUrl({
  videoId = null,
  listId = null,
  autoplay = true,
}: {
  videoId?: string | null;
  listId?: string | null;
  autoplay?: boolean;
}): string {
  const params = new URLSearchParams({
    autoplay: autoplay ? '1' : '0',
    rel: '0',
    modestbranding: '1',
    playsinline: '1',
  });
  if (listId && !videoId) {
    params.set('listType', 'playlist');
    params.set('list', listId);
    return `https://www.youtube-nocookie.com/embed/videoseries?${params.toString()}`;
  }
  if (listId) params.set('list', listId);
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId || '')}?${params.toString()}`;
}

export function loadSavedTracks(): MusicTrack[] {
  if (typeof window === 'undefined') return [...DEFAULT_TRACKS];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(MUSIC_STORAGE_KEY) || 'null');
    if (Array.isArray(parsed) && parsed.length) return parsed;
  } catch {}
  return [...DEFAULT_TRACKS];
}

export function saveTracks(tracks: MusicTrack[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      MUSIC_STORAGE_KEY,
      JSON.stringify(tracks.filter(t => t.kind === 'youtube').slice(0, 24)),
    );
  } catch {}
}
