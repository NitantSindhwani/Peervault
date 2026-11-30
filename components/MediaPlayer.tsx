'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import {
  Play,
  Pause,
  SpeakerHigh,
  SpeakerSimpleSlash,
  CornersOut,
  ArrowsIn,
  MusicNotes,
  DownloadSimple,
  WarningCircle,
  Camera,
} from '@phosphor-icons/react';
import { formatBytes } from '@/lib/utils/format';

export interface MediaPlayerProps {
  src: string;
  fileName: string;
  fileSize?: number;
  mimeType?: string;
  type?: 'video' | 'audio';
  isLivePreview?: boolean;
}

export function MediaPlayer({
  src,
  fileName,
  fileSize,
  mimeType,
  type = 'video',
  isLivePreview = false,
}: MediaPlayerProps) {
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const getMediaEl = (): HTMLMediaElement | null => (type === 'video' ? videoElRef.current : audioElRef.current);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPercent, setBufferedPercent] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [resolution, setResolution] = useState<{ w: number; h: number } | null>(null);

  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    const media = type === 'video' ? videoElRef.current : audioElRef.current;
    if (!media) return;

    queueMicrotask(() => {
      setMediaError(null);
      setCurrentTime(0);
      setDuration(0);
      setIsPlaying(false);
      setResolution(null);
    });

    const onTimeUpdate = () => setCurrentTime(media.currentTime);
    const onDuration = () => {
      if (media.duration && isFinite(media.duration)) {
        setDuration(media.duration);
      }
      if (media instanceof HTMLVideoElement && media.videoWidth > 0 && media.videoHeight > 0) {
        setResolution({ w: media.videoWidth, h: media.videoHeight });
      }
    };
    const onProgress = () => {
      if (media.buffered.length > 0 && media.duration > 0) {
        const end = media.buffered.end(media.buffered.length - 1);
        setBufferedPercent(Math.min(100, (end / media.duration) * 100));
      }
    };
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onEnded = () => setIsPlaying(false);
    const onError = () => {
      const code = media.error?.code;
      const hint =
        code === 4
          ? 'Your browser cannot natively decode this video codec container. Save the file to play it locally.'
          : code === 3
          ? 'Media stream decoding hit an incompatible frame. Try saving the file locally to inspect.'
          : 'Unable to play media inline in this browser.';
      setMediaError(hint);
      setIsPlaying(false);
    };
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };

    media.addEventListener('timeupdate', onTimeUpdate);
    media.addEventListener('loadedmetadata', onDuration);
    media.addEventListener('durationchange', onDuration);
    media.addEventListener('progress', onProgress);
    media.addEventListener('play', onPlay);
    media.addEventListener('pause', onPause);
    media.addEventListener('ended', onEnded);
    media.addEventListener('error', onError);
    document.addEventListener('fullscreenchange', onFsChange);

    // Explicitly trigger load in case src updated dynamically
    try {
      media.load();
    } catch {}

    return () => {
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
      media.removeEventListener('timeupdate', onTimeUpdate);
      media.removeEventListener('loadedmetadata', onDuration);
      media.removeEventListener('durationchange', onDuration);
      media.removeEventListener('progress', onProgress);
      media.removeEventListener('play', onPlay);
      media.removeEventListener('pause', onPause);
      media.removeEventListener('ended', onEnded);
      media.removeEventListener('error', onError);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, [src, type]);

  const togglePlay = useCallback(async () => {
    const media = type === 'video' ? videoElRef.current : audioElRef.current;
    if (!media || mediaError) return;
    if (!media.paused) {
      media.pause();
    } else {
      try {
        await media.play();
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'NotSupportedError') {
          setMediaError('This video codec is not supported by inline browser playback. Save the file to play locally.');
        }
      }
    }
  }, [mediaError, type]);

  const toggleMute = useCallback(() => {
    const media = type === 'video' ? videoElRef.current : audioElRef.current;
    if (!media) return;
    const nextMuted = !isMuted;
    media.muted = nextMuted;
    setIsMuted(nextMuted);
  }, [isMuted, type]);

  const captureVideoFrame = useCallback(() => {
    const video = videoElRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    const baseName = fileName.replace(/\.[^/.]+$/, '');
    a.download = `${baseName}_frame.png`;
    a.click();
  }, [fileName]);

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
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        void togglePlay();
      } else if (e.code === 'KeyF' && type === 'video') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        toggleMute();
      } else if (e.code === 'ArrowRight') {
        const media = type === 'video' ? videoElRef.current : audioElRef.current;
        if (media && isFinite(media.duration)) {
          try {
            media.currentTime = Math.min(media.duration, media.currentTime + 5);
          } catch {}
        }
      } else if (e.code === 'ArrowLeft') {
        const media = type === 'video' ? videoElRef.current : audioElRef.current;
        if (media) {
          try {
            media.currentTime = Math.max(0, media.currentTime - 5);
          } catch {}
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [type, togglePlay, toggleFullscreen, toggleMute]);

  const handleVolumeChange = (newVolume: number) => {
    const media = getMediaEl();
    if (!media) return;
    setVolume(newVolume);
    media.volume = newVolume;
    media.muted = newVolume === 0;
    setIsMuted(newVolume === 0);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value);
    setCurrentTime(time);
    const media = getMediaEl();
    if (media) {
      try {
        media.currentTime = time;
      } catch {
        // Seek target not buffered yet
      }
    }
  };

  const handleSpeedChange = (speed: number) => {
    setPlaybackSpeed(speed);
    const media = getMediaEl();
    if (media) media.playbackRate = speed;
  };

  const formatTime = (seconds: number) => {
    if (isNaN(seconds) || !isFinite(seconds)) return '00:00';
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    if (hrs > 0) {
      return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const handleMouseMove = () => {
    setShowControls(true);
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    controlsTimeoutRef.current = setTimeout(() => {
      if (isPlaying) setShowControls(false);
    }, 3000);
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      className={`relative w-full rounded-lg bg-[var(--bg-inset)] border border-[var(--border-color)] overflow-hidden group transition-all ${
        isFullscreen ? 'fixed inset-0 z-50 h-screen w-screen max-h-none rounded-none border-none flex flex-col justify-between bg-black' : ''
      }`}
    >
      {/* Top Info Bar */}
      <div className="px-4 py-2.5 bg-[var(--bg-surface)] border-b border-[var(--border-color)] flex items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          {isLivePreview && (
            <span className="w-2 h-2 rounded-full bg-[var(--accent)] shrink-0" />
          )}
          <span className="font-medium text-[var(--text-primary)] truncate">{fileName}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0 font-mono text-[11px] text-[var(--text-secondary)]">
          {resolution && <span>{resolution.w}×{resolution.h}</span>}
          {mimeType && mimeType !== 'application/octet-stream' && (
            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-inset)] border border-[var(--border-color)] text-[10px]">
              {mimeType.split('/')[1]?.toUpperCase() || mimeType}
            </span>
          )}
          {fileSize && fileSize > 0 ? (
            <span className="text-[var(--accent)] font-semibold">{formatBytes(fileSize)}</span>
          ) : null}
        </div>
      </div>

      {/* Media Viewport */}
      <div className={`relative bg-black flex items-center justify-center ${isFullscreen ? 'flex-1 h-full w-full max-h-none overflow-hidden' : 'min-h-[260px] max-h-[500px]'}`}>
        {mediaError ? (
          <div className="p-8 text-center space-y-4 max-w-md mx-auto">
            <div className="w-12 h-12 rounded-lg bg-red-500/10 border border-red-500/30 text-[var(--error)] flex items-center justify-center mx-auto">
              <WarningCircle className="w-6 h-6" weight="bold" />
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-semibold text-[var(--text-primary)]">Inline Playback Unavailable</p>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{mediaError}</p>
            </div>
            <a
              href={src}
              download={fileName}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[var(--accent)] text-[#0B0B0D] text-xs font-semibold hover:opacity-90 transition-opacity"
            >
              <DownloadSimple className="w-4 h-4" weight="bold" />
              <span>Save File & Open Locally</span>
            </a>
          </div>
        ) : type === 'video' ? (
          <video
            ref={videoElRef}
            src={src}
            playsInline
            preload="auto"
            onClick={() => void togglePlay()}
            className={`w-full object-contain cursor-pointer ${isFullscreen ? 'h-full max-h-none' : 'h-full max-h-[500px]'}`}
          />
        ) : (
          <div className="p-10 text-center space-y-4 w-full">
            <div className="w-14 h-14 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--accent)] flex items-center justify-center mx-auto">
              <MusicNotes className="w-7 h-7" weight="bold" />
            </div>
            <audio
              ref={audioElRef}
              src={src}
              preload="auto"
            />
            <p className="text-sm font-medium text-[var(--text-primary)]">
              {fileName}{' '}
              {fileSize && fileSize > 0 ? (
                <span className="text-xs font-mono text-[var(--text-secondary)] font-normal">
                  · {formatBytes(fileSize)}
                </span>
              ) : null}
            </p>
          </div>
        )}

        {/* Center Play Trigger */}
        {!isPlaying && !mediaError && (
          <button
            type="button"
            onClick={() => void togglePlay()}
            aria-label="Play media"
            className="absolute inset-0 m-auto w-14 h-14 rounded-full bg-[var(--accent)] text-[#0B0B0D] flex items-center justify-center shadow-lg hover:scale-105 transition-transform cursor-pointer"
          >
            <Play className="w-6 h-6 ml-0.5" weight="fill" />
          </button>
        )}
      </div>

      {/* Control Bar */}
      {!mediaError && (
        <div
          className={`bg-[var(--bg-surface)] border-t border-[var(--border-color)] px-4 py-3 space-y-2.5 transition-opacity duration-200 ${
            isFullscreen
              ? `absolute bottom-0 inset-x-0 bg-black/85 backdrop-blur-md ${showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'}`
              : 'opacity-100'
          }`}
        >
          {/* Scrubber with Buffer Indicator */}
          <div className="space-y-1">
            <label htmlFor="media-scrubber-input" className="sr-only">
              Seek Media Time
            </label>
            <div className="relative h-4 flex items-center">
              <div className="absolute inset-x-0 h-1 bg-[var(--border-color)] rounded-full overflow-hidden pointer-events-none">
                <div
                  className="h-full bg-[var(--text-muted)]/60 transition-all"
                  style={{ width: `${bufferedPercent}%` }}
                />
                <div
                  className="h-full bg-[var(--accent)] -mt-1 transition-all"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <input
                id="media-scrubber-input"
                name="mediaScrubber"
                type="range"
                min={0}
                max={duration || 100}
                step={0.1}
                value={currentTime}
                onChange={handleSeek}
                className="relative z-10 w-full accent-[var(--accent)] h-4 opacity-0 cursor-pointer"
              />
            </div>
            <div className="flex justify-between font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
              <span>{formatTime(currentTime)}</span>
              <span>{formatTime(duration)}</span>
            </div>
          </div>

          {/* Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-primary)]">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => void togglePlay()}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="px-2.5 py-1.5 rounded-md bg-[var(--bg-inset)] text-[var(--accent)] border border-[var(--border-color)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
              >
                {isPlaying ? <Pause className="w-4 h-4" weight="fill" /> : <Play className="w-4 h-4" weight="fill" />}
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Unmute' : 'Mute'}
                  className="text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
                >
                  {isMuted || volume === 0 ? <SpeakerSimpleSlash className="w-4 h-4 text-[var(--error)]" /> : <SpeakerHigh className="w-4 h-4" />}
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
                  className="w-16 accent-[var(--accent)] h-1 bg-[var(--border-color)] rounded cursor-pointer"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 bg-[var(--bg-inset)] px-1.5 py-1 rounded-md border border-[var(--border-color)] font-mono text-[10px]">
                {[0.75, 1, 1.25, 1.5, 2].map((s) => (
                  <button
                    type="button"
                    key={s}
                    onClick={() => handleSpeedChange(s)}
                    className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                      playbackSpeed === s
                        ? 'bg-[var(--accent)] text-[#0B0B0D] font-bold'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {s}x
                  </button>
                ))}
              </div>

              {type === 'video' && resolution && (
                <button
                  type="button"
                  onClick={captureVideoFrame}
                  aria-label="Capture video frame as PNG"
                  className="p-1.5 rounded-md bg-[var(--bg-inset)] text-[var(--text-secondary)] border border-[var(--border-color)] hover:text-[var(--accent)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
                  title="Capture Video Frame (PNG)"
                >
                  <Camera className="w-4 h-4" />
                </button>
              )}

              {type === 'video' && (
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className="p-1.5 rounded-md bg-[var(--bg-inset)] text-[var(--text-secondary)] border border-[var(--border-color)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
                  title="Toggle Fullscreen (F)"
                >
                  {isFullscreen ? <ArrowsIn className="w-4 h-4" /> : <CornersOut className="w-4 h-4" />}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
