'use client';

import { useState, useRef, useEffect } from 'react';
import { ChatText, PaperPlaneRight, LockKey, CaretDown, CaretUp } from '@phosphor-icons/react';
import type { PeerChatMessage } from '@/lib/webrtc/diagnostics';

interface PeerChatPanelProps {
  messages: PeerChatMessage[];
  onSendMessage: (text: string) => Promise<boolean> | boolean;
  localRole: 'sender' | 'receiver';
  encryptionMode: string;
  disabled?: boolean;
}

export function PeerChatPanel({
  messages,
  onSendMessage,
  localRole,
  encryptionMode,
  disabled = false,
}: PeerChatPanelProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [seenCount, setSeenCount] = useState(0);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  const unreadCount = isOpen ? 0 : Math.max(0, messages.length - seenCount);

  useEffect(() => {
    if (isOpen) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [isOpen, messages.length]);

  const handleToggle = () => {
    setSeenCount(messages.length);
    setIsOpen((prev) => !prev);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || sending || disabled) return;
    setSending(true);
    setSendError(null);
    try {
      const ok = await onSendMessage(draft);
      if (ok) {
        setDraft('');
      } else {
        setSendError('Peer control channel is not open yet.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-lg overflow-hidden">
      <button
        id="peer-chat-toggle"
        type="button"
        onClick={handleToggle}
        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-inset)]/60 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <ChatText className="w-4 h-4 text-[var(--accent)] shrink-0" weight="bold" />
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            Encrypted Peer Chat
          </span>
          <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-[var(--bg-inset)] border border-[var(--border-color)] text-[var(--text-secondary)] truncate hidden sm:inline">
            {encryptionMode}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {unreadCount > 0 && (
            <span
              data-testid="peer-chat-unread"
              className="px-2 py-0.5 rounded-full bg-[var(--accent)] text-[#0B0B0D] font-mono text-[10px] font-bold tabular-nums"
            >
              {unreadCount} new
            </span>
          )}
          <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
            {messages.length} msg{messages.length === 1 ? '' : 's'}
          </span>
          {isOpen ? (
            <CaretUp className="w-4 h-4 text-[var(--text-secondary)]" />
          ) : (
            <CaretDown className="w-4 h-4 text-[var(--text-secondary)]" />
          )}
        </div>
      </button>

      {isOpen && (
        <div className="border-t border-[var(--border-color)] p-4 space-y-3 bg-[var(--bg-inset)]/40">
          <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[var(--text-muted)]">
            <span className="flex items-center gap-1.5 text-[var(--success)]">
              <LockKey className="w-3.5 h-3.5" weight="bold" />
              <span>Ephemeral WebRTC control lane · Zero server storage</span>
            </span>
            <span>Role: {localRole}</span>
          </div>

          <div
            id="peer-chat-messages"
            className="h-44 overflow-y-auto rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] p-3 space-y-2"
          >
            {messages.length === 0 ? (
              <div className="h-full flex items-center justify-center text-center text-xs font-mono text-[var(--text-muted)]">
                Send an encrypted note directly to the connected peer device.
              </div>
            ) : (
              messages.map((msg) => {
                const isMine = msg.sender === localRole;
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-md px-3 py-2 text-xs break-words border ${
                        isMine
                          ? 'bg-[var(--accent)]/15 border-[var(--accent)]/40 text-[var(--text-primary)]'
                          : 'bg-[var(--bg-surface)] border-[var(--border-color)] text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="whitespace-pre-wrap leading-relaxed">{msg.text}</div>
                      <div className="mt-1 flex items-center gap-2 font-mono text-[9px] text-[var(--text-muted)]">
                        <span>{isMine ? 'You' : msg.sender === 'sender' ? 'Sender' : 'Recipient'}</span>
                        <span>·</span>
                        <span>{new Date(msg.timestamp).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                        <span>·</span>
                        <span className="text-[var(--success)]">{msg.encrypted ? 'AES-GCM' : 'DTLS'}</span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={listEndRef} />
          </div>

          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <label htmlFor="peer-chat-input" className="sr-only">Encrypted message to peer</label>
            <input
              id="peer-chat-input"
              type="text"
              maxLength={2000}
              value={draft}
              disabled={disabled || sending}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={disabled ? 'Waiting for control channel...' : 'Write an encrypted message (E2EE)...'}
              className="flex-1 px-3 py-2 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] disabled:opacity-50"
            />
            <button
              id="peer-chat-send-btn"
              type="submit"
              disabled={disabled || sending || !draft.trim()}
              className="px-3.5 py-2 rounded-md bg-[var(--accent)] text-[#0B0B0D] text-xs font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer flex items-center gap-1.5 shrink-0"
            >
              <PaperPlaneRight className="w-3.5 h-3.5" weight="fill" />
              <span>Send</span>
            </button>
          </form>

          {sendError && (
            <p className="font-mono text-[11px] text-[var(--error)]">{sendError}</p>
          )}
        </div>
      )}
    </div>
  );
}
