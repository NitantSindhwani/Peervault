'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import {
  Play,
  Pause,
  SpeakerHigh,
  SpeakerSimpleSlash,
  CornersOut,
  ArrowsIn,
  Clock,
} from '@phosphor-icons/react';
import { formatBytes } from '@/lib/utils/format';

export interface MediaPlayerProps {
  src: string;
  fileName: string;
  fileSize?: number;
  type?: 'video' | 'audio';
  isLivePreview?: boolean;
}

export function MediaPlayer({ src, fileName, fileSize, type = 'video', isLivePreview = false }: MediaPlayerProps) {
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);

  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    const media = mediaRef.current;
    if (!media) return;

    const onTimeUpdate = () => setCurrentTime(media.currentTime);
    const onLoadedMetadata = () => setDuration(media.duration);
    const onEnded = () => setIsPlaying(false);
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };

    media.addEventListener('timeupdate', onTimeUpdate);
    media.addEventListener('loadedmetadata', onLoadedMetadata);
    media.addEventListener('ended', onEnded);
    document.addEventListener('fullscreenchange', onFsChange);

    return () => {
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
      media.removeEventListener('timeupdate', onTimeUpdate);
      media.removeEventListener('loadedmetadata', onLoadedMetadata);
      media.removeEventListener('ended', onEnded);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, [src]);

  const togglePlay = useCallback(() => {
    if (!mediaRef.current) return;
    if (isPlaying) {
      mediaRef.current.pause();
      setIsPlaying(false);
    } else {
      mediaRef.current.play();
      setIsPlaying(true);
    }
  }, [isPlaying]);

  const toggleMute = useCallback(() => {
    if (!mediaRef.current) return;
    const nextMuted = !isMuted;
    mediaRef.current.muted = nextMuted;
    setIsMuted(nextMuted);
  }, [isMuted]);

  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.activeElement?.tagName === 'INPUT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'KeyF' && type === 'video') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        toggleMute();
      } else if (e.code === 'ArrowRight' && mediaRef.current) {
        try {
          mediaRef.current.currentTime = Math.min(mediaRef.current.duration, mediaRef.current.currentTime + 5);
        } catch {}
      } else if (e.code === 'ArrowLeft' && mediaRef.current) {
        try {
          mediaRef.current.currentTime = Math.max(0, mediaRef.current.currentTime - 5);
        } catch {}
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [type, togglePlay, toggleFullscreen, toggleMute]);

  const handleVolumeChange = (newVolume: number) => {
    if (!mediaRef.current) return;
    setVolume(newVolume);
    mediaRef.current.volume = newVolume;
    setIsMuted(newVolume === 0);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value);
    setCurrentTime(time);
    if (mediaRef.current) {
      try {
        mediaRef.current.currentTime = time;
      } catch {
        // Seek target not buffered yet
      }
    }
  };

  const handleSpeedChange = (speed: number) => {
    setPlaybackSpeed(speed);
    if (mediaRef.current) mediaRef.current.playbackRate = speed;
  };

  const formatTime = (seconds: number) => {
    if (isNaN(seconds)) return '00:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const handleMouseMove = () => {
    setShowControls(true);
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    controlsTimeoutRef.current = setTimeout(() => {
      if (isPlaying) setShowControls(false);
    }, 3000);
  };

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      className={`relative w-full rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] overflow-hidden shadow-2xl group font-mono transition-all ${
        isFullscreen ? 'fixed inset-0 z-50 h-screen w-screen max-h-none rounded-none border-none flex flex-col justify-between bg-black' : ''
      }`}
    >
      {/* Media Element */}
      <div className={`relative bg-black flex items-center justify-center ${isFullscreen ? 'flex-1 h-full w-full max-h-none overflow-hidden' : 'min-h-[260px] max-h-[500px]'}`}>
        {isLivePreview && (
          <div className="absolute top-3 left-3 z-20 flex items-center gap-2 px-3 py-1 rounded-full bg-black/80 border border-[var(--accent)]/50 text-[10px] text-[var(--accent)] font-bold shadow-lg backdrop-blur-md">
            <span className="w-2 h-2 rounded-full bg-[var(--accent)] animate-ping" />
            <span>LIVE P2P STREAM PREVIEW</span>
          </div>
        )}

        {/* Video Top Title & Size Overlay */}
        {type === 'video' && (
          <div
            className={`absolute top-0 inset-x-0 bg-gradient-to-b from-black/80 via-black/40 to-transparent p-4 flex items-center justify-between text-xs font-mono text-white/90 z-20 transition-opacity duration-300 pointer-events-none ${
              showControls || !isPlaying ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <span className="font-bold truncate max-w-[70%]">{fileName}</span>
            {fileSize && fileSize > 0 ? (
              <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-black/60 border border-white/20 text-[var(--accent)] font-semibold shrink-0">
                {formatBytes(fileSize)}
              </span>
            ) : null}
          </div>
        )}

        {type === 'video' ? (
          <video
            // @ts-ignore
            ref={mediaRef}
            src={src}
            onClick={togglePlay}
            className={`w-full object-contain cursor-pointer ${isFullscreen ? 'h-full max-h-none' : 'h-full max-h-[500px]'}`}
          />
        ) : (
          <div className="p-12 text-center space-y-4">
            <div className="w-16 h-16 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--accent)] flex items-center justify-center mx-auto">
              <Clock className="w-8 h-8" />
            </div>
            <audio
              // @ts-ignore
              ref={mediaRef}
              src={src}
            />
            <p className="text-sm font-bold text-[var(--text-primary)]">
              {fileName} {fileSize && fileSize > 0 ? <span className="text-xs font-mono text-[var(--text-secondary)] font-normal">• {formatBytes(fileSize)}</span> : null}
            </p>
          </div>
        )}

        {/* Big Play Overlay Button on Hover */}
        {!isPlaying && (
          <button
            onClick={togglePlay}
            className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-[var(--accent)] text-[var(--bg-main)] flex items-center justify-center shadow-2xl hover:scale-110 transition-transform cursor-pointer glow-amber"
          >
            <Play className="w-8 h-8 ml-1" weight="fill" />
          </button>
        )}
      </div>

      {/* Control Bar Overlay */}
      <div
        className={`absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent p-4 space-y-3 transition-opacity duration-300 ${
          showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Scrubber Range Input */}
        <div className="space-y-1">
          <label htmlFor="media-scrubber-input" className="sr-only">
            Seek Video Time
          </label>
          <input
            id="media-scrubber-input"
            name="mediaScrubber"
            type="range"
            min={0}
            max={duration || 100}
            step={0.1}
            value={currentTime}
            onChange={handleSeek}
            className="w-full accent-[var(--accent)] bg-gray-700 h-1.5 rounded-lg cursor-pointer appearance-none"
          />
          <div className="flex justify-between text-[10px] text-[var(--text-secondary)]">
            <span>{formatTime(currentTime)}</span>
            <span>{formatTime(duration)}</span>
          </div>
        </div>

        {/* Controls Row */}
        <div className="flex items-center justify-between gap-4 text-xs text-[var(--text-primary)]">
          
          {/* Left Controls: Play, Volume */}
          <div className="flex items-center gap-3">
            <button
              onClick={togglePlay}
              className="p-2 rounded-lg bg-[var(--bg-surface)] text-[var(--accent)] border border-[var(--border-color)] hover:border-[var(--accent)] transition-colors cursor-pointer"
            >
              {isPlaying ? <Pause className="w-4 h-4" weight="fill" /> : <Play className="w-4 h-4 ml-0.5" weight="fill" />}
            </button>

            {/* Volume Control */}
            <div className="flex items-center gap-2">
              <button onClick={toggleMute} className="text-[var(--text-secondary)] hover:text-[var(--accent)]">
                {isMuted || volume === 0 ? <SpeakerSimpleSlash className="w-4 h-4 text-red-400" /> : <SpeakerHigh className="w-4 h-4" />}
              </button>
              <label htmlFor="media-volume-input" className="sr-only">
                Volume Control
              </label>
              <input
                id="media-volume-input"
                name="mediaVolume"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                className="w-16 accent-[var(--accent)] h-1 bg-gray-700 rounded-lg cursor-pointer"
              />
            </div>
          </div>

          {/* Right Controls: Speed Selector, Fullscreen */}
          <div className="flex items-center gap-3">
            {/* Speed Selector */}
            <div className="flex items-center gap-1 bg-[var(--bg-surface)] px-2 py-1 rounded-lg border border-[var(--border-color)] text-[10px]">
              {[0.75, 1, 1.25, 1.5, 2].map((s) => (
                <button
                  key={s}
                  onClick={() => handleSpeedChange(s)}
                  className={`px-1.5 py-0.5 rounded ${
                    playbackSpeed === s ? 'bg-[var(--accent)] text-[var(--bg-main)] font-bold' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {s}x
                </button>
              ))}
            </div>

            {type === 'video' && (
              <button
                onClick={toggleFullscreen}
                className="p-2 rounded-lg bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-color)] hover:border-[var(--accent)] transition-colors cursor-pointer"
                title="Toggle Fullscreen (F)"
              >
                {isFullscreen ? <ArrowsIn className="w-4 h-4" /> : <CornersOut className="w-4 h-4" />}
              </button>
            )}
          </div>

        </div>
      </div>
    </div>
  );
}
