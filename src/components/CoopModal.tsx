import { FormEvent, useEffect, useState } from 'react';
import { CoopConnectionStatus } from '../game/coopClient';
import { CoopRoomSnapshot, CoopSessionInfo } from '../game/coopTypes';

interface CoopModalProps {
  connectionStatus: CoopConnectionStatus;
  room: CoopRoomSnapshot | null;
  session: CoopSessionInfo | null;
  error: string | null;
  initialCode?: string;
  onCreate: (name: string) => void;
  onJoin: (code: string, name: string) => void;
  onStart: () => void;
  onLeave: () => void;
  onClose: () => void;
}

export function CoopModal({
  connectionStatus,
  room,
  session,
  error,
  initialCode = '',
  onCreate,
  onJoin,
  onStart,
  onLeave,
  onClose,
}: CoopModalProps) {
  const [callsign, setCallsign] = useState<string>(initialCode ? 'Ghost-2' : 'Ghost-1');
  const [joinCode, setJoinCode] = useState<string>(initialCode.toUpperCase().slice(0, 6));
  const [copied, setCopied] = useState<'none' | 'code' | 'link'>('none');

  useEffect(() => {
    if (initialCode) setJoinCode(initialCode.toUpperCase().slice(0, 6));
  }, [initialCode]);

  const handleCreate = () => onCreate(callsign.trim() || 'Ghost-1');
  const handleJoinSubmit = (e: FormEvent) => {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (code.length === 6) onJoin(code, callsign.trim() || 'Ghost-2');
  };

  const handleCopy = async (kind: 'code' | 'link') => {
    if (!room) return;
    const text = kind === 'code' ? room.code : `${window.location.origin}${window.location.pathname}?coop=${room.code}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied('none'), 1600);
    } catch {
      setCopied('none');
    }
  };

  const isHost = Boolean(room && session && room.hostId === session.playerId);
  const canStart = isHost && (room?.players.filter((p) => p.connected).length ?? 0) >= 2;
  const slot1 = room?.players.find((p) => p.slot === 1) ?? null;
  const slot2 = room?.players.find((p) => p.slot === 2) ?? null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-3 sm:p-5"
      style={{ backgroundColor: 'rgba(9, 10, 12, 0.84)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Co-Op Multiplayer Lobby"
      data-testid="coop-modal"
    >
      <div
        className="w-full max-w-lg max-h-[92vh] flex flex-col text-[#f0e9dc] overflow-hidden"
        style={{
          backgroundColor: '#181a1c',
          border: '1px solid rgba(56, 189, 248, 0.34)',
          borderTop: '3px solid #38bdf8',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.72)',
        }}
      >
        <div className="shrink-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-white/10 bg-[#141618]">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              data-testid="coop-back-btn"
              onClick={room ? onLeave : onClose}
              className="min-h-[38px] px-3 font-display text-sm font-semibold uppercase tracking-[0.1em] text-[#f0e9dc] bg-white/8 hover:bg-white/15 cursor-pointer shrink-0"
            >
              {room ? 'Leave' : 'Back'}
            </button>
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-[0.16em] text-[#38bdf8] leading-tight">2-Player Co-Op</div>
              <h2 className="font-display text-2xl font-bold uppercase tracking-[0.05em] leading-none truncate">
                {room ? 'Squad Room' : 'Play With a Friend'}
              </h2>
            </div>
          </div>
          <span
            className="text-[10px] uppercase tracking-[0.12em] px-2 py-1 shrink-0 font-semibold"
            style={{
              backgroundColor: connectionStatus === 'connected' ? 'rgba(56, 189, 248, 0.16)' : connectionStatus === 'connecting' ? 'rgba(199, 167, 98, 0.18)' : 'rgba(217, 72, 59, 0.2)',
              color: connectionStatus === 'connected' ? '#7dd3fc' : connectionStatus === 'connecting' ? '#e2c278' : '#f28b82',
            }}
          >
            {connectionStatus === 'connected' ? 'Online' : connectionStatus === 'connecting' ? 'Connecting' : 'Offline'}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div role="alert" data-testid="coop-error" className="px-3.5 py-2.5 text-sm text-[#ffd6d2]" style={{ backgroundColor: 'rgba(180, 42, 32, 0.26)', borderLeft: '3px solid #d9483b' }}>
              {error}
            </div>
          )}

          {!room ? (
            <>
              <div>
                <label htmlFor="coop-callsign" className="block text-[11px] uppercase tracking-[0.14em] text-[#b8b0a1] mb-1.5">Your Callsign</label>
                <input
                  id="coop-callsign"
                  data-testid="coop-callsign-input"
                  type="text"
                  maxLength={16}
                  value={callsign}
                  onChange={(e) => setCallsign(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 bg-[#101214] text-[#f0e9dc] border border-white/20 focus:border-[#38bdf8] focus:outline-none text-base"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                <div className="p-4 flex flex-col justify-between gap-3" style={{ backgroundColor: 'rgba(56, 189, 248, 0.06)', border: '1px solid rgba(56, 189, 248, 0.28)' }}>
                  <div>
                    <div className="font-display text-lg font-bold uppercase tracking-[0.06em] text-[#7dd3fc]">Host Squad</div>
                    <p className="text-xs text-[#c7bfb0] mt-1 leading-relaxed">Create a private 2-player room and share the code or link.</p>
                  </div>
                  <button type="button" data-testid="coop-create-btn" onClick={handleCreate} className="w-full min-h-[44px] font-display text-base font-bold uppercase tracking-[0.12em] bg-[#38bdf8] text-[#08131a] hover:bg-[#7dd3fc] cursor-pointer">
                    Create Co-Op Room
                  </button>
                </div>
                <form onSubmit={handleJoinSubmit} className="p-4 flex flex-col justify-between gap-3" style={{ backgroundColor: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(240, 233, 220, 0.16)' }}>
                  <div>
                    <label htmlFor="coop-code-input" className="block font-display text-lg font-bold uppercase tracking-[0.06em] text-[#c7a762]">Join Friend</label>
                    <input
                      id="coop-code-input"
                      data-testid="coop-code-input"
                      type="text"
                      maxLength={6}
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                      placeholder="ROOM CODE"
                      autoCapitalize="characters"
                      autoCorrect="off"
                      spellCheck={false}
                      className="mt-2 w-full min-h-[42px] px-3 bg-[#101214] text-[#f0e9dc] border border-white/20 focus:border-[#c7a762] focus:outline-none font-display text-xl font-bold tracking-[0.22em] text-center uppercase"
                    />
                  </div>
                  <button type="submit" data-testid="coop-join-btn" disabled={joinCode.length !== 6} className="w-full min-h-[44px] font-display text-base font-bold uppercase tracking-[0.12em] bg-[#c7a762] text-[#141311] hover:bg-[#d8bb7a] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer">
                    Join Room
                  </button>
                </form>
              </div>
            </>
          ) : (
            <>
              <div className="p-4 flex flex-wrap items-center justify-between gap-3" style={{ backgroundColor: '#101316', border: '1px solid rgba(56, 189, 248, 0.3)' }}>
                <div>
                  <div className="text-[10px] uppercase tracking-[0.16em] text-[#9eb2bf]">Room Code</div>
                  <div data-testid="coop-room-code" className="font-display text-4xl font-bold tracking-[0.22em] text-[#7dd3fc] leading-tight select-all tabular-nums">{room.code}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => void handleCopy('code')} className="min-h-[40px] px-3.5 text-xs font-display font-bold uppercase tracking-[0.1em] bg-white/10 hover:bg-white/18 text-[#f0e9dc] cursor-pointer">
                    {copied === 'code' ? 'Copied!' : 'Copy Code'}
                  </button>
                  <button type="button" onClick={() => void handleCopy('link')} className="min-h-[40px] px-3.5 text-xs font-display font-bold uppercase tracking-[0.1em] bg-[#38bdf8]/20 hover:bg-[#38bdf8]/30 border border-[#38bdf8]/50 text-[#e0f2fe] cursor-pointer">
                    {copied === 'link' ? 'Link Copied!' : 'Copy Invite Link'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" data-testid="coop-slots">
                {[{ slot: 1 as const, label: 'Slot 1 · Host', player: slot1 }, { slot: 2 as const, label: 'Slot 2 · Friend', player: slot2 }].map(({ slot, label, player }) => {
                  const isMe = Boolean(player && session && player.id === session.playerId);
                  return (
                    <div key={slot} data-testid={`coop-slot-${slot}`} className="px-4 py-3.5 flex items-center justify-between gap-2" style={{ backgroundColor: player ? 'rgba(56, 189, 248, 0.08)' : 'rgba(255, 255, 255, 0.03)', border: `1px solid ${player ? 'rgba(56, 189, 248, 0.42)' : 'rgba(240, 233, 220, 0.14)'}` }}>
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase tracking-[0.14em] text-[#9eb2bf]">{label}</div>
                        <div className="font-display text-xl font-bold truncate mt-0.5 text-[#f0e9dc]">{player ? player.name : 'Waiting for friend...'}</div>
                      </div>
                      {player && (
                        <span className="text-[10px] uppercase tracking-[0.1em] px-2 py-0.5 shrink-0 font-bold" style={{ backgroundColor: isMe ? '#c7a762' : 'rgba(56, 189, 248, 0.24)', color: isMe ? '#141311' : '#bae6fd' }}>
                          {isMe ? 'You' : player.connected ? 'Ready' : 'Offline'}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="pt-1 flex flex-col gap-2">
                {isHost ? (
                  <button type="button" data-testid="coop-start-btn" disabled={!canStart} onClick={onStart} className="w-full min-h-[48px] font-display text-lg font-bold uppercase tracking-[0.14em] bg-[#c7a762] text-[#141311] hover:bg-[#d8bb7a] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer">
                    {canStart ? 'Start Co-Op Mission' : 'Waiting for 2nd Player (1/2)'}
                  </button>
                ) : (
                  <div className="w-full min-h-[46px] flex items-center justify-center font-display text-base uppercase tracking-[0.1em] text-[#bae6fd]" style={{ backgroundColor: 'rgba(56, 189, 248, 0.1)', border: '1px solid rgba(56, 189, 248, 0.3)' }}>
                    Waiting for Host to Launch...
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
