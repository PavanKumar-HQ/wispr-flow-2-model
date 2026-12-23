import React, { useState, useEffect } from 'react';
import {
  Play,
  Pause,
  SkipForward,
  SkipBack,
  VolumeX,
  Volume2,
  Search,
  Music,
} from 'lucide-react';
import { safeInvoke, safeListen } from '../../lib/ipc';
import { NowPlayingInfo } from '../../types';

type MusicService = 'spotify' | 'apple_music' | 'youtube_music' | 'youtube';

interface FocusChannel {
  id: string;
  name: string;
  subtitle: string;
  query: string;
  tag: string;
  iconBg: string;
}

const CURATED_CHANNELS: FocusChannel[] = [
  {
    id: 'lofi-girl',
    name: 'Lofi Girl Coding Radio',
    subtitle: 'Beats to relax & code to',
    query: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
    tag: 'LIVE',
    iconBg: 'bg-amber/15 text-amber-800',
  },
  {
    id: 'raag-focus',
    name: 'Indian Classical Raag',
    subtitle: 'Meditative Sitar & Flute',
    query: 'indian classical sitar flute deep focus',
    tag: 'FOCUS',
    iconBg: 'bg-emerald-50 text-emerald-700',
  },
  {
    id: 'chillhop',
    name: 'Chillhop Beats',
    subtitle: 'Soft instrumental lo-fi jazz',
    query: 'chillhop beats to code to',
    tag: 'LO-FI',
    iconBg: 'bg-orange-50 text-orange-700',
  },
  {
    id: 'synthwave',
    name: 'Synthwave Coding',
    subtitle: 'Retro electronic beats',
    query: 'synthwave coding focus music',
    tag: 'BEATS',
    iconBg: 'bg-purple-50 text-purple-700',
  },
  {
    id: 'rain',
    name: 'Heavy Rain & Thunder',
    subtitle: 'Ambient focus soundscape',
    query: 'rain sounds for studying focus noise blocker',
    tag: 'NATURE',
    iconBg: 'bg-sky-50 text-sky-700',
  },
  {
    id: 'hans-zimmer',
    name: 'Interstellar & Zimmer Piano',
    subtitle: 'Cinematic flow soundscapes',
    query: 'interstellar hans zimmer piano study focus',
    tag: 'CINEMA',
    iconBg: 'bg-rose-50 text-rose-700',
  },
];

export const MediaWidget: React.FC = () => {
  const [selectedService, setSelectedService] = useState<MusicService>(() => {
    try {
      return (localStorage.getItem('voxquest_preferred_music_service') as MusicService) || 'spotify';
    } catch {
      return 'spotify';
    }
  });

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [nowPlaying, setNowPlaying] = useState<NowPlayingInfo | null>(null);
  const [isSystemAudioPlaying, setIsSystemAudioPlaying] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    safeInvoke<NowPlayingInfo | null>('get_now_playing_cmd').then((info) => {
      if (!cancelled && info) setNowPlaying(info);
    });

    safeListen<NowPlayingInfo | null>('now-playing-changed', (e) => {
      if (!cancelled) setNowPlaying(e.payload);
    }).then((fn) => {
      unlisten = fn;
    });

    const checkAudio = () => {
      if (cancelled || document.hidden) return;
      safeInvoke<boolean>('is_system_audio_playing')
        .then((playing) => {
          if (!cancelled) setIsSystemAudioPlaying(Boolean(playing));
        })
        .catch(() => {});
    };
    checkAudio();
    const timer = setInterval(checkAudio, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
      if (unlisten) unlisten();
    };
  }, []);

  const isPlaying = Boolean(nowPlaying?.is_playing || isSystemAudioPlaying);

  const handleSelectService = (service: MusicService) => {
    setSelectedService(service);
    try {
      localStorage.setItem('voxquest_preferred_music_service', service);
    } catch {}
  };

  const handlePlayQuery = async (query: string, label: string) => {
    try {
      const serviceName = selectedService === 'spotify' ? 'Spotify' : selectedService === 'apple_music' ? 'Apple Music' : selectedService === 'youtube_music' ? 'YouTube Music' : 'YouTube';
      setFeedback(`Playing "${label}" on ${serviceName}...`);
      await safeInvoke('play_music_cmd', { query, service: selectedService });
      setTimeout(() => setFeedback(null), 3000);
    } catch (e) {
      console.error('Play error:', e);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    const term = searchQuery.trim();
    handlePlayQuery(term, term);
    setSearchQuery('');
  };

  const handleMediaControl = async (action: 'playpause' | 'next' | 'previous' | 'mute') => {
    try {
      if (action === 'mute') setIsMuted(!isMuted);
      const res = await safeInvoke<string>('media_control_cmd', { action });
      if (res) {
        setFeedback(res);
        setTimeout(() => setFeedback(null), 2000);
      }
    } catch (e) {
      console.error('Media control error:', e);
    }
  };

  return (
    <div
      data-tauri-no-drag
      className="bg-white dark:bg-darkTealSurface rounded-2xl p-4 border border-charcoal/15 dark:border-darkTealBorder shadow-sm space-y-3.5 font-sans select-none text-charcoal dark:text-cream"
    >
      {/* Feedback banner */}
      {feedback && (
        <div className="p-2 rounded-xl bg-darkTeal text-white text-xs font-bold text-center animate-fadeIn shadow-2xs">
          {feedback}
        </div>
      )}

      {/* Frosted Now Playing Artwork Banner (zero video decoding, real track state + static album art) */}
      <div
        className="relative rounded-2xl overflow-hidden min-h-[156px] flex flex-col justify-between p-3.5 text-white shadow-md border border-white/20"
        style={{
          background:
            'radial-gradient(120% 100% at 15% 15%, rgba(221, 164, 77, 0.42) 0%, transparent 55%), radial-gradient(110% 100% at 88% 82%, rgba(44, 163, 153, 0.55) 0%, transparent 58%), linear-gradient(145deg, #0B3A37 0%, #062927 55%, #16242E 100%)',
        }}
      >
        {nowPlaying?.artwork_url && (
          <>
            <img
              src={nowPlaying.artwork_url}
              alt=""
              className="absolute inset-0 w-full h-full object-cover object-center scale-105"
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgba(8, 16, 18, 0.52) 0%, rgba(8, 16, 18, 0.32) 45%, rgba(8, 16, 18, 0.80) 100%)',
              }}
            />
          </>
        )}

        <div className="relative z-10 flex items-start justify-between gap-2.5">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[9.5px] font-mono font-bold uppercase tracking-wider bg-black/35 backdrop-blur-md border border-white/15 text-amber">
              <span className={`w-1.5 h-1.5 rounded-full ${isPlaying ? 'bg-emerald-400 animate-pulse' : 'bg-white/50'}`} />
              <span>{isPlaying ? 'Now Playing' : 'Idle'}</span>
              {nowPlaying?.source && (
                <span className="text-white/80">· {nowPlaying.source}</span>
              )}
            </div>
            <div className="text-sm sm:text-base font-extrabold tracking-tight text-white truncate mt-2 drop-shadow-sm">
              {nowPlaying?.title || (isPlaying ? 'System Audio Playing' : 'No track playing')}
            </div>
            {nowPlaying?.artist && (
              <div className="text-[11px] font-medium text-white/80 truncate drop-shadow-xs">
                {nowPlaying.artist}
              </div>
            )}
          </div>
          {nowPlaying?.artwork_url ? (
            <img
              src={nowPlaying.artwork_url}
              alt={nowPlaying.title || 'Album art'}
              className="w-11 h-11 rounded-xl object-cover border border-white/25 shadow-md shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-xl bg-white/12 backdrop-blur-md border border-white/20 flex items-center justify-center shrink-0">
              <Music className="w-4 h-4 text-amber" />
            </div>
          )}
        </div>

        {/* Floating frosted glass control bar (inspired by reference) */}
        <div
          className="relative z-10 mt-4 px-3 py-2 rounded-xl flex items-center justify-between gap-2 shadow-lg"
          style={{
            backgroundColor: 'rgba(12, 18, 20, 0.62)',
            backdropFilter: 'blur(18px) saturate(160%)',
            WebkitBackdropFilter: 'blur(18px) saturate(160%)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
          }}
        >
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleMediaControl('previous')}
              className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/12 active:scale-90 transition-all cursor-pointer"
              title="Previous Track"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleMediaControl('playpause')}
              className="w-8 h-8 rounded-lg bg-white text-[#073B37] hover:bg-amber hover:text-charcoal flex items-center justify-center active:scale-90 transition-all shadow-sm cursor-pointer"
              title={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
            </button>
            <button
              type="button"
              onClick={() => handleMediaControl('next')}
              className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/12 active:scale-90 transition-all cursor-pointer"
              title="Next Track"
            >
              <SkipForward className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => handleMediaControl('mute')}
            className={`p-1.5 rounded-lg transition-all cursor-pointer ${
              isMuted
                ? 'bg-terracotta text-white'
                : 'text-white/80 hover:text-white hover:bg-white/12'
            }`}
            title={isMuted ? 'Unmute System Audio' : 'Mute System Audio'}
          >
            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Header Bar: Service Picker */}
      <div className="space-y-2 pb-2 border-b border-charcoal/10 dark:border-darkTealBorder">

        {/* Destination Service Selector Tabs: Spotify, Apple Music, YouTube Music, YouTube */}
        <div className="grid grid-cols-4 gap-1 pt-1">
          {[
            { id: 'spotify' as const, label: 'Spotify', color: 'bg-emerald-600' },
            { id: 'apple_music' as const, label: 'Apple Music', color: 'bg-rose-600' },
            { id: 'youtube_music' as const, label: 'YT Music', color: 'bg-red-600' },
            { id: 'youtube' as const, label: 'YouTube', color: 'bg-red-700' },
          ].map((srv) => (
            <button
              key={srv.id}
              type="button"
              onClick={() => handleSelectService(srv.id)}
              className={`py-1.5 px-2 rounded-xl text-[10px] font-bold transition-all border text-center cursor-pointer ${
                selectedService === srv.id
                  ? `${srv.color} text-white border-transparent shadow-xs`
                  : 'bg-stone-50 hover:bg-stone-100 text-charcoal/70 border-charcoal/15'
              }`}
            >
              {srv.label}
            </button>
          ))}
        </div>
      </div>

      {/* Instant Search & Direct Link Player */}
      <form onSubmit={handleSearchSubmit} className="flex gap-2">
        <div className="relative flex-1 min-w-0">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Search song, artist, playlist or paste link into ${selectedService === 'spotify' ? 'Spotify' : selectedService === 'apple_music' ? 'Apple Music' : 'YouTube'}...`}
            className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-charcoal/20 bg-stone-50 focus:outline-none focus:border-darkTeal font-medium"
          />
          <Search className="w-3.5 h-3.5 text-charcoal/40 absolute left-2.5 top-2.5" />
        </div>
        <button
          type="submit"
          className="px-4 py-2 bg-darkTeal hover:bg-darkTeal/90 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-2xs active:scale-95 cursor-pointer shrink-0"
        >
          <Play className="w-3 h-3 fill-current" />
          <span>Play</span>
        </button>
      </form>

      {/* Curated Coding & Focus Channels */}
      <div className="space-y-1.5">
        <div className="text-[10px] font-bold uppercase tracking-wider text-charcoal/50 flex items-center justify-between">
          <span>Curated Flow Stations</span>
          <span className="text-[9px] text-charcoal/40">1-click play</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {CURATED_CHANNELS.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => handlePlayQuery(ch.query, ch.name)}
              className="flex items-center justify-between p-2.5 rounded-xl bg-[#F6F6F2] dark:bg-darkTealElevated hover:bg-[#EBEBE4] dark:hover:bg-darkTealCanvas border border-charcoal/15 dark:border-darkTealBorder transition-all text-left active:scale-95 cursor-pointer group"
            >
              <div className="min-w-0 pr-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className={`text-[8px] font-black uppercase px-1 py-0.2 rounded font-mono shrink-0 ${ch.iconBg}`}>
                    {ch.tag}
                  </span>
                  <span className="text-xs font-bold text-charcoal dark:text-cream leading-tight">{ch.name}</span>
                </div>
                <div className="text-[10px] text-charcoal/70 dark:text-sage leading-tight mt-0.5">{ch.subtitle}</div>
              </div>

              <div className="w-6 h-6 rounded-lg bg-white dark:bg-darkTealSurface group-hover:bg-darkTeal dark:group-hover:bg-darkTealAccent group-hover:text-white text-darkTeal dark:text-cream border border-charcoal/10 dark:border-darkTealBorder flex items-center justify-center shrink-0 transition-colors shadow-2xs">
                <Play className="w-2.5 h-2.5 fill-current ml-0.5" />
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="text-[10px] text-charcoal/60 dark:text-sage text-center font-medium pt-1 border-t border-charcoal/10 dark:border-darkTealBorder">
        Speak: <span className="font-mono text-darkTeal dark:text-mint font-bold">"play &lt;song&gt; on {selectedService === 'spotify' ? 'Spotify' : selectedService === 'apple_music' ? 'Apple Music' : 'YouTube'}"</span> while dictating.
      </div>
    </div>
  );
};
