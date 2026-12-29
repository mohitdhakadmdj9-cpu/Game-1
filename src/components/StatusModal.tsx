import { GamePhase, RunSummary } from '../game/types';

interface StatusModalProps {
  phase: GamePhase;
  summary: RunSummary | null;
  onResume: () => void;
  onOpenLoadout: () => void;
  onOpenSettings: () => void;
  onRestart: () => void;
  onTitle: () => void;
}

function formatTime(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function StatusModal({
  phase,
  summary,
  onResume,
  onOpenLoadout,
  onOpenSettings,
  onRestart,
  onTitle,
}: StatusModalProps) {
  if (phase !== 'paused' && phase !== 'victory' && phase !== 'defeat') {
    return null;
  }

  const isVictory = phase === 'victory';
  const isPause = phase === 'paused';
  const accent = isVictory || isPause ? '#d2b063' : '#d9483b';

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center p-4 backdrop-blur-sm"
      style={{ backgroundColor: 'rgba(8, 9, 11, 0.72)' }}
      role="dialog"
      aria-modal="true"
      aria-label={isPause ? 'Game Paused' : isVictory ? 'Base Secured' : 'Mission Failed'}
    >
      <div
        className="tactical-panel w-full max-w-md px-8 py-7 text-[#f3ede0]"
        style={{
          borderTop: `2.5px solid ${accent}`,
        }}
      >
        <div className="flex items-center gap-2.5 mb-1.5">
          <span className="inline-block w-5 h-[1.5px]" style={{ backgroundColor: accent }} aria-hidden="true" />
          <span
            className="text-[11px] uppercase tracking-[0.22em] font-semibold"
            style={{ color: accent }}
          >
            {isPause ? 'Tactical Hold' : isVictory ? 'Stronghold Secured' : 'Operator Down'}
          </span>
        </div>

        <h2 className="font-display text-5xl font-bold tracking-[0.06em] uppercase leading-none mb-6">
          {isPause ? 'Paused' : isVictory ? 'Victory' : 'Defeated'}
        </h2>

        {!isPause && summary && (
          <div className="mb-6 pb-5 border-y border-[#d2b063]/20 py-4 tabular-nums space-y-4">
            <div className="grid grid-cols-3 gap-3 divide-x divide-white/10">
              <div className="pr-2">
                <div className="text-[10px] uppercase tracking-[0.14em] text-[#b4aa97]">{isVictory ? 'Clear Time' : 'Eliminated'}</div>
                <div className="font-display text-3xl font-bold mt-0.5 leading-none">{isVictory ? formatTime(summary.elapsedSeconds) : `${summary.kills}/${summary.enemiesTotal}`}</div>
              </div>
              <div className="px-3">
                <div className="text-[10px] uppercase tracking-[0.14em] text-[#b4aa97]">{summary.coop ? 'Squad Score' : 'Score'}</div>
                <div className="font-display text-3xl font-bold mt-0.5 leading-none text-[#dfc17a]">{summary.score}</div>
              </div>
              <div className="pl-3">
                <div className="text-[10px] uppercase tracking-[0.14em] text-[#b4aa97]">{isVictory ? 'Headshots' : 'Best Score'}</div>
                <div className="font-display text-3xl font-bold mt-0.5 leading-none">{isVictory ? summary.headshots : summary.bestScore}</div>
              </div>
            </div>
            {summary.coop && (
              <div data-testid="coop-summary-breakdown" className="space-y-1.5 pt-3 border-t border-white/10">
                <div className="text-[10px] uppercase tracking-[0.16em] text-[#38bdf8]">Squad Breakdown · Room {summary.coop.roomCode}</div>
                {summary.coop.players.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                    style={{
                      backgroundColor: p.isMe ? 'rgba(210, 176, 99, 0.12)' : 'rgba(56, 189, 248, 0.08)',
                      borderLeft: `2px solid ${p.isMe ? '#d2b063' : '#38bdf8'}`,
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-display text-base font-bold text-[#f3ede0] truncate">{p.name}</span>
                      {p.isMe && <span className="text-[9px] uppercase tracking-[0.12em] px-1.5 py-0.5 bg-[#d2b063] text-[#141311] font-bold">You</span>}
                    </div>
                    <div className="flex items-center gap-3 text-[#d6cbb6] shrink-0">
                      <span>KO {p.kills}</span>
                      <span>HS {p.headshots}</span>
                      <span className="text-[#dfc17a] font-semibold">{p.score}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-col gap-2.5">
          {isPause ? (
            <button type="button" onClick={onResume} className="tactical-btn-primary w-full min-h-[48px] py-2.5 font-display text-lg font-bold tracking-[0.16em] uppercase cursor-pointer">
              Resume
            </button>
          ) : (
            <button type="button" data-start="true" onClick={onRestart} className="tactical-btn-primary w-full min-h-[48px] py-2.5 font-display text-lg font-bold tracking-[0.16em] uppercase cursor-pointer">
              {summary?.coop ? 'Play Again Together' : isVictory ? 'Play Again' : 'Try Again'}
            </button>
          )}

          {isPause ? (
            <>
              <button
                type="button"
                onClick={onOpenSettings}
                className="tactical-btn-secondary w-full min-h-[46px] py-2.5 font-display text-base font-semibold tracking-[0.14em] uppercase cursor-pointer"
              >
                Customize Controls
              </button>
              <button
                type="button"
                onClick={onRestart}
                className="tactical-btn-secondary w-full min-h-[46px] py-2.5 font-display text-base font-semibold tracking-[0.14em] uppercase cursor-pointer"
                style={{ borderColor: 'rgba(240, 233, 220, 0.2)' }}
              >
                Restart Mission
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onOpenLoadout}
              className="tactical-btn-secondary w-full min-h-[46px] py-2.5 font-display text-base font-semibold tracking-[0.14em] uppercase cursor-pointer"
            >
              Change Loadout
            </button>
          )}

          <button
            type="button"
            onClick={onTitle}
            className="w-full min-h-[42px] py-2 text-xs uppercase tracking-[0.18em] text-[#bfb6a6] hover:text-[#f3ede0] transition-colors cursor-pointer"
          >
            Return to Title
          </button>
        </div>
      </div>
    </div>
  );
}
