interface TitleScreenProps {
  bestScore: number;
  loadoutLabel: string;
  onDeploy: () => void;
  onOpenCoop: () => void;
  onOpenLoadout: () => void;
  onOpenSettings: () => void;
}

export function TitleScreen({
  bestScore,
  loadoutLabel,
  onDeploy,
  onOpenCoop,
  onOpenLoadout,
  onOpenSettings,
}: TitleScreenProps) {
  return (
    <div
      className="fixed inset-0 z-20 flex flex-col justify-between pointer-events-none"
      aria-label="Bastion Zero Title Screen"
    >
      {/* Classic cinema left-third scrim + subtle perimeter vignette */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(94deg, rgba(11, 10, 9, 0.90) 0%, rgba(12, 11, 9, 0.66) 34%, rgba(12, 11, 9, 0.16) 62%, rgba(12, 11, 9, 0.10) 100%)',
        }}
      />
      <div className="absolute inset-0 film-vignette pointer-events-none" />
      <div
        className="absolute inset-x-0 top-0 h-20"
        style={{
          background: 'linear-gradient(180deg, rgba(10, 9, 8, 0.72) 0%, rgba(10, 9, 8, 0) 100%)',
        }}
      />
      <div
        className="absolute inset-x-0 bottom-0 h-24"
        style={{
          background: 'linear-gradient(0deg, rgba(10, 9, 8, 0.84) 0%, rgba(10, 9, 8, 0) 100%)',
        }}
      />

      {/* Classic subtle top classification header bar */}
      <div
        className="relative px-6 sm:px-14 pt-4 sm:pt-7 flex items-center justify-between text-[10px] sm:text-[11px] uppercase tracking-[0.26em] text-[#d6c9ae]/80 hud-text-shadow"
        style={{ paddingLeft: 'max(1.5rem, env(safe-area-inset-left))', paddingRight: 'max(1.5rem, env(safe-area-inset-right))' }}
      >
        <div className="flex items-center gap-3">
          <span className="inline-block w-6 h-[1px] bg-[#c9a85d]" aria-hidden="true" />
          <span className="text-[#dfc17a] font-semibold">Sector 04</span>
          <span className="text-[#d6c9ae]/45" aria-hidden="true">·</span>
          <span>Desert Stronghold</span>
        </div>
        {bestScore > 0 && (
          <div className="hidden sm:flex items-center gap-2.5 tabular-nums">
            <span className="text-[#d6c9ae]/65">Record</span>
            <span className="font-display text-lg font-bold tracking-[0.06em] text-[#f3ede0] leading-none">{bestScore}</span>
          </div>
        )}
      </div>

      {/* Left-third Classic Military Emblem & Primary Actions */}
      <div
        className="relative px-6 sm:px-14 max-w-2xl"
        style={{ paddingLeft: 'max(1.5rem, env(safe-area-inset-left))' }}
      >
        <div className="mb-3 sm:mb-5">
          <svg
            viewBox="0 0 436 116"
            className="w-[258px] sm:w-[420px] h-auto"
            role="img"
            aria-label="Bastion Zero"
          >
            {/* Classic hex optic crest with fine double hairline */}
            <g fill="none">
              <polygon
                points="38,10 68,27 68,63 38,80 8,63 8,27"
                fill="rgba(14,15,17,0.82)"
                stroke="#d2b063"
                strokeWidth="2"
              />
              <polygon
                points="38,17 61,30 61,60 38,73 15,60 15,30"
                stroke="rgba(210,176,99,0.34)"
                strokeWidth="1"
              />
              <circle cx="38" cy="45" r="10.5" stroke="#f3ede0" strokeWidth="1.8" />
              <line x1="38" y1="24" x2="38" y2="35" stroke="#d2b063" strokeWidth="1.6" />
              <line x1="38" y1="55" x2="38" y2="66" stroke="#d2b063" strokeWidth="1.6" />
              <line x1="17" y1="45" x2="27" y2="45" stroke="#d2b063" strokeWidth="1.6" />
              <line x1="49" y1="45" x2="59" y2="45" stroke="#d2b063" strokeWidth="1.6" />
              <circle cx="38" cy="45" r="2.2" fill="#d9483b" />
            </g>

            {/* Classic bold condensed wordmark */}
            <text
              x="88"
              y="55"
              fill="#f3ede0"
              fontFamily="Barlow Condensed, sans-serif"
              fontWeight="700"
              fontSize="60"
              letterSpacing="4"
            >
              BASTION
            </text>
            <line x1="89" y1="64" x2="394" y2="64" stroke="rgba(210,176,99,0.42)" strokeWidth="1" />
            <text
              x="90"
              y="96"
              fill="#d8b666"
              fontFamily="Barlow Condensed, sans-serif"
              fontWeight="600"
              fontSize="36"
              letterSpacing="12"
            >
              ZERO
            </text>
            <line x1="252" y1="86" x2="394" y2="86" stroke="#d2b063" strokeWidth="1.5" opacity="0.6" />
          </svg>
        </div>

        <p className="text-sm sm:text-[15px] text-[#e1d7c5]/92 max-w-md leading-relaxed mb-6 sm:mb-7 hud-text-shadow">
          Breach the desert stronghold, work tactical cover, and clear every hostile with cinematic last-bullet takedowns.
        </p>

        <div className="flex flex-wrap items-center gap-3 sm:gap-3.5 pointer-events-auto">
          <button
            type="button"
            data-start="true"
            onClick={onDeploy}
            className="tactical-btn-primary font-display text-xl font-bold tracking-[0.18em] uppercase min-h-[50px] px-11 py-3 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f3ede0] whitespace-nowrap shrink-0"
          >
            Deploy
          </button>

          <button
            type="button"
            data-testid="open-coop-btn"
            onClick={onOpenCoop}
            className="tactical-btn-secondary font-display text-lg font-bold tracking-[0.14em] uppercase min-h-[50px] px-6 py-3 cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-2"
            style={{
              borderColor: 'rgba(56, 189, 248, 0.52)',
              color: '#e0f2fe',
            }}
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 text-[#38bdf8]" fill="none" stroke="currentColor" strokeWidth="2.1">
              <circle cx="9" cy="8" r="3.2" />
              <path d="M3 19c0-3 2.7-5 6-5s6 2 6 5" />
              <circle cx="17" cy="9" r="2.6" />
              <path d="M16 14.3c2.8.3 5 2 5 4.7" />
            </svg>
            Co-Op
          </button>

          <button
            type="button"
            data-testid="open-loadout-btn"
            onClick={onOpenLoadout}
            className="tactical-btn-secondary font-display text-base font-semibold tracking-[0.14em] uppercase min-h-[50px] px-5 py-3 cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-2.5"
          >
            <span>Loadout</span>
            <span className="text-[11px] font-sans font-semibold tracking-normal px-1.5 py-0.5 bg-black/50 border border-[#d2b063]/30 text-[#dfc17a]">
              {loadoutLabel}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="tactical-btn-secondary font-display text-base font-semibold tracking-[0.14em] uppercase min-h-[50px] px-5 py-3 cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 text-[#d2b063]" fill="none" stroke="currentColor" strokeWidth="1.9">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            Controls
          </button>

          {bestScore > 0 && (
            <div className="sm:hidden text-sm text-[#e0d8c8] hud-text-shadow tabular-nums ml-1">
              <div className="text-[10px] uppercase tracking-[0.16em] text-[#d2b063]">Best</div>
              <div className="font-display text-xl font-bold leading-tight">{bestScore}</div>
            </div>
          )}
        </div>
      </div>

      {/* Classic fine-ruled bottom control legend */}
      <div
        className="relative px-6 sm:px-14 pb-4 text-[11px] uppercase tracking-[0.14em] text-[#d9cfb9]/82 hud-text-shadow"
        style={{ paddingBottom: 'max(1.1rem, env(safe-area-inset-bottom))', paddingLeft: 'max(1.5rem, env(safe-area-inset-left))' }}
      >
        <div className="border-t border-[#d2b063]/20 pt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
          <div className="hidden md:flex flex-wrap items-center gap-x-4 gap-y-1">
            <span><strong className="text-[#dfc17a] font-semibold">WASD</strong> Move</span>
            <span className="text-[#d2b063]/40" aria-hidden="true">|</span>
            <span><strong className="text-[#dfc17a] font-semibold">LMB</strong> Fire</span>
            <span className="text-[#d2b063]/40" aria-hidden="true">|</span>
            <span><strong className="text-[#dfc17a] font-semibold">RMB</strong> Aim</span>
            <span className="text-[#d2b063]/40" aria-hidden="true">|</span>
            <span><strong className="text-[#dfc17a] font-semibold">C</strong> Cover</span>
            <span className="text-[#d2b063]/40" aria-hidden="true">|</span>
            <span><strong className="text-[#dfc17a] font-semibold">X</strong> Crouch</span>
            <span className="text-[#d2b063]/40" aria-hidden="true">|</span>
            <span><strong className="text-[#dfc17a] font-semibold">G</strong> Shield Wall</span>
            <span className="text-[#d2b063]/40" aria-hidden="true">|</span>
            <span><strong className="text-[#dfc17a] font-semibold">R</strong> Reload</span>
            <span className="text-[#d2b063]/40" aria-hidden="true">|</span>
            <span><strong className="text-[#dfc17a] font-semibold">E / Q</strong> Grab &amp; Throw</span>
          </div>
          <div className="flex md:hidden flex-wrap items-center gap-x-3 gap-y-1">
            <span><strong className="text-[#dfc17a] font-semibold">Left Stick</strong> Move</span>
            <span className="text-[#d2b063]/40" aria-hidden="true">|</span>
            <span><strong className="text-[#dfc17a] font-semibold">Drag Fire</strong> Aim &amp; Shoot</span>
            <span className="text-[#d2b063]/40" aria-hidden="true">|</span>
            <span>Landscape Tactical</span>
          </div>
        </div>
      </div>
    </div>
  );
}
