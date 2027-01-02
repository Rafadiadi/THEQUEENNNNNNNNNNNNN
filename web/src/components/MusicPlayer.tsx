'use client';

import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { buildYouTubeEmbedUrl, loadSavedTracks, parseYouTubeInput, saveTracks } from '@/lib/music';
import type { MusicTrack } from '@/lib/types';

interface MusicPlayerProps {
  open: boolean;
  onClose: () => void;
  onPlayingChange: (playing: boolean) => void;
}

export function MusicPlayer({ open, onClose, onPlayingChange }: MusicPlayerProps) {
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [current, setCurrent] = useState<MusicTrack | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setTracks(loadSavedTracks());
  }, []);

  useEffect(() => {
    onPlayingChange(Boolean(current));
  }, [current, onPlayingChange]);

  useEffect(() => {
    return () => {
      if (current?.kind === 'local' && current.url) {
        try { URL.revokeObjectURL(current.url); } catch {}
      }
    };
  }, [current]);

  function stopPlayback() {
    if (current?.kind === 'local' && current.url) {
      try { URL.revokeObjectURL(current.url); } catch {}
    }
    setCurrent(null);
  }

  function handleAddYouTube(event: FormEvent) {
    event.preventDefault();
    const parsed = parseYouTubeInput(urlInput);
    if (!parsed) {
      setError('Tempel link video atau playlist YouTube yang valid (youtube.com/watch?v=... atau youtu.be/...).');
      return;
    }
    setError('');
    const existing = tracks.find(t => t.videoId === parsed.videoId && t.listId === parsed.listId);
    if (existing) {
      setCurrent(existing);
      setUrlInput('');
      setTitleInput('');
      return;
    }
    const fallbackTitle = parsed.listId && !parsed.videoId
      ? `Playlist YouTube (${parsed.listId.slice(0, 8)})`
      : `YouTube (${parsed.videoId || parsed.listId})`;
    const nextTrack: MusicTrack = {
      id: `yt-${Date.now().toString(36)}`,
      kind: 'youtube',
      title: titleInput.trim().slice(0, 48) || fallbackTitle,
      videoId: parsed.videoId,
      listId: parsed.listId,
    };
    const nextList = [nextTrack, ...tracks];
    setTracks(nextList);
    saveTracks(nextList);
    setCurrent(nextTrack);
    setUrlInput('');
    setTitleInput('');
  }

  function handleRemove(id: string) {
    const nextList = tracks.filter(t => t.id !== id);
    setTracks(nextList);
    saveTracks(nextList);
    if (current?.id === id) setCurrent(null);
  }

  function handleLocalFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (current?.kind === 'local' && current.url) {
      try { URL.revokeObjectURL(current.url); } catch {}
    }
    const url = URL.createObjectURL(file);
    setError('');
    setCurrent({
      id: `local-${Date.now()}`,
      kind: 'local',
      title: file.name.replace(/\.[^.]+$/, ''),
      url,
    });
    event.target.value = '';
  }

  // Keep mounted while playing even when drawer is minimized so music never cuts out.
  const keepStageMounted = Boolean(current);

  return (
    <aside
      id="musicDrawer"
      className="music-drawer"
      aria-label="Pemutar musik YouTube"
      style={{ display: open ? 'grid' : 'none' }}
    >
      <div className="music-head">
        <div>
          <strong>Pemutar Musik</strong>
          <small>{current ? `Memutar: ${current.title}` : 'Pilih lagu atau tempel link YouTube'}</small>
        </div>
        <div className="music-head-actions">
          {current && (
            <button type="button" className="text-btn" onClick={stopPlayback}>Hentikan</button>
          )}
          <button type="button" className="close" aria-label="Tutup panel musik" onClick={onClose}>×</button>
        </div>
      </div>

      {keepStageMounted && current && (
        <div className="music-stage">
          {current.kind === 'youtube' ? (
            <iframe
              key={`${current.videoId || ''}-${current.listId || ''}`}
              title={`Pemutar YouTube: ${current.title}`}
              src={buildYouTubeEmbedUrl({ videoId: current.videoId, listId: current.listId, autoplay: true })}
              width={320}
              height={180}
              allow="autoplay; encrypted-media; picture-in-picture"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
          ) : (
            <audio key={current.url || 'local'} src={current.url || ''} controls autoPlay />
          )}
        </div>
      )}

      <form className="music-form" onSubmit={handleAddYouTube}>
        <label htmlFor="musicUrlInput" className="visually-hidden">Link YouTube atau Playlist</label>
        <input
          id="musicUrlInput"
          type="url"
          placeholder="Tempel link video atau playlist YouTube…"
          value={urlInput}
          onChange={e => setUrlInput(e.target.value)}
        />
        <div className="music-form-row">
          <label htmlFor="musicTitleInput" className="visually-hidden">Judul lagu (opsional)</label>
          <input
            id="musicTitleInput"
            type="text"
            maxLength={48}
            placeholder="Nama lagu (opsional)"
            value={titleInput}
            onChange={e => setTitleInput(e.target.value)}
          />
          <button type="submit" className="primary">Putar</button>
        </div>
        {error && <p className="music-error" role="alert">{error}</p>}
      </form>

      <div>
        <label htmlFor="musicLocalFile" className="secondary music-file-btn">
          Putar file audio lokal (MP3 / WAV / OGG)
        </label>
        <input id="musicLocalFile" type="file" accept="audio/*" hidden onChange={handleLocalFile} />
      </div>

      <div className="music-list">
        {tracks.map(track => {
          const active = current?.id === track.id;
          return (
            <div key={track.id} className={`music-item${active ? ' active' : ''}`}>
              <button type="button" className="music-item-play" onClick={() => setCurrent(track)}>
                {track.title}
              </button>
              <button
                type="button"
                className="music-item-del"
                aria-label={`Hapus ${track.title}`}
                onClick={() => handleRemove(track.id)}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
