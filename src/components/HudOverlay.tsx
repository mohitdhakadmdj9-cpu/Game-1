import { memo, RefObject } from 'react';
import { CoopHudState } from '../game/coopTypes';
import { WEAPONS } from '../game/mapData';
import { HudSnapshot } from '../game/types';

interface HudOverlayProps {
  hud: HudSnapshot;
  coopHud?: CoopHudState;
  minimapRef: RefObject<HTMLCanvasElement | null>;
  crosshairRef: RefObject<HTMLDivElement | null>;
  damageVignetteRef: RefObject<HTMLDivElement | null>;
  hitArcLayerRef: RefObject<HTMLDivElement | null>;
  enemyBarsLayerRef: RefObject<HTMLDivElement | null>;
  showTouchControls: boolean;
  onToggleTouch: () => void;
  onOpenSettings: () => void;
  onToggleMute: () => void;
  onPause: () => void;
  onRestart: () => void;
  onSkipIntro?: () => void;
  onSkipExtract?: () => void;
}

export const HudOverlay = memo(function HudOverlay({
  hud,
  coopHud,
  minimapRef,
  crosshairRef,
  damageVignetteRef,
  hitArcLayerRef,
  enemyBarsLayerRef,
  showTouchControls,
  onToggleTouch,
  onOpenSettings,
  onToggleMute,
  onPause,
  onRestart,
  onSkipIntro,
  onSkipExtract,
}: HudOverlayProps) {
  const hpPct = Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100));
  const ghostPct = Math.max(0, Math.min(100, (hud.ghostHp / hud.maxHp) * 100));
  const isLowHp = hpPct <= 30;
  const cinematicActive = hud.killCamActive || hud.introActive || hud.extractActive;

  return (
    <div className="fixed inset-0 z-10 pointer-events-none overflow-hidden">
      {/* Subtle filmic perimeter vignette for depth & classic cinema framing */}
      <div className="film-vignette fixed inset-0 pointer-events-none" aria-hidden="true" />

      {/* Kept hidden (replaced by crisp directional hit arcs + on-character impact flash/flinch) */}
      <div
        ref={damageVignetteRef}
        className="fixed inset-0 pointer-events-none"
        style={{ opacity: 0, display: 'none' }}
      />

      {/* Directional Curved Hit-Indicator Arcs (driven directly via DOM ref at 60 FPS) */}
      <div
        ref={hitArcLayerRef}
        className="fixed inset-0 pointer-events-none"
        aria-hidden="true"
      >
        {[0, 1, 2].map((idx) => (
          <div
            key={idx}
            className="fixed left-1/2 top-1/2 pointer-events-none"
            style={{
              width: '172px',
              height: '172px',
              opacity: 0,
              transform: 'translate(-50%, -50%) rotate(0deg)',
              willChange: 'transform, opacity',
            }}
          >
            <svg viewBox="0 0 172 172" className="w-full h-full overflow-visible">
              <defs>
                <filter id={`hitArcGlow-${idx}`} x="-30%" y="-30%" width="160%" height="160%">
                  <feGaussianBlur stdDeviation="2.4" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>
              {/* Outer crimson-amber curved taper arc pointing toward attacker at top (0°) */}
              <path
                d="M 52 24 A 72 72 0 0 1 120 24"
                fill="none"
                stroke="#ff5a3c"
                strokeWidth="4.5"
                strokeLinecap="round"
                filter={`url(#hitArcGlow-${idx})`}
              />
              {/* Crisp bright warm-white inner core for sharp tactical readability */}
              <path
                d="M 62 20 A 72 72 0 0 1 110 20"
                fill="none"
                stroke="#fff4df"
                strokeWidth="2.0"
                strokeLinecap="round"
              />
              {/* Small directional center chevron pointing toward incoming threat */}
              <path
                d="M 80 12 L 86 5 L 92 12"
                fill="none"
                stroke="#fff4df"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        ))}
      </div>

      {/* World-space Enemy Health Bars (driven directly via DOM pool at 60 FPS) */}
      <div
        ref={enemyBarsLayerRef}
        className="fixed inset-0 pointer-events-none"
        aria-hidden="true"
      />

      {/* Top-Left Cluster: Tactical Minimap + Objective Counter */}
      <div
        className={`fixed flex items-start transition-opacity duration-200 ${
          showTouchControls ? 'top-2.5 left-2.5 gap-2' : 'top-4 left-4 gap-3'
        }`}
        style={{
          opacity: cinematicActive ? 0 : 1,
          paddingTop: 'env(safe-area-inset-top)',
          paddingLeft: 'env(safe-area-inset-left)',
        }}
      >
        <div
          className="relative shrink-0"
          style={{
            border: '1px solid rgba(210, 176, 99, 0.45)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.52), inset 0 0 0 1px rgba(0,0,0,0.45)',
          }}
        >
          <canvas
            ref={minimapRef}
            width={112}
            height={112}
            className="block"
            aria-label="Tactical radar minimap"
            style={{
              width: showTouchControls ? '68px' : '112px',
              height: showTouchControls ? '68px' : '112px',
            }}
          />
          <span className="absolute -top-px -left-px w-2 h-2 border-t-2 border-l-2 border-[#dfc17a] pointer-events-none" />
          <span className="absolute -bottom-px -right-px w-2 h-2 border-b-2 border-r-2 border-[#dfc17a] pointer-events-none" />
        </div>
        <div
          className={`tactical-panel ${showTouchControls ? 'px-2 py-1 max-w-[116px]' : 'px-3.5 py-2'}`}
        >
          <div className="text-[10px] uppercase tracking-[0.16em] text-[#dfc17a] leading-tight truncate font-semibold">
            {hud.sectorLabel}
          </div>
          <div className="flex items-baseline gap-1.5 mt-0.5">
            <span
              data-testid="enemies-remaining"
              className={`font-display font-bold leading-none text-[#f3ede0] tabular-nums ${
                showTouchControls ? 'text-2xl' : 'text-3xl'
              }`}
            >
              {hud.enemiesRemaining}
            </span>
            <span className="text-[11px] text-[#cfc5b2] tabular-nums">
              / {hud.enemiesTotal}
            </span>
          </div>
          {!showTouchControls && (
            <div className="mt-1 pt-1 border-t border-white/10 text-[10px] uppercase tracking-[0.08em] text-[#e0d8c8]/85 tabular-nums flex items-center gap-2">
              <span>Score <strong className="text-[#dfc17a] font-semibold">{hud.score}</strong></span>
              <span aria-hidden="true" className="text-[#d2b063]/40">·</span>
              <span>KO <strong className="text-[#f3ede0] font-semibold">{hud.kills}</strong></span>
            </div>
          )}
        </div>

        {coopHud?.active && coopHud.partner && (
          <div
            data-testid="coop-partner-card"
            className={showTouchControls ? 'px-2 py-1 min-w-[106px]' : 'px-3 py-2 min-w-[152px]'}
            style={{ backgroundColor: 'rgba(14, 22, 28, 0.88)', borderBottom: `2px solid ${coopHud.partner.downed ? '#d9483b' : '#38bdf8'}` }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase tracking-[0.12em] text-[#7dd3fc] font-semibold truncate max-w-[92px]">{coopHud.partner.name}</span>
              <span className="text-[9px] uppercase tracking-[0.08em] text-[#9eb2bf] tabular-nums shrink-0">{coopHud.roomCode}</span>
            </div>
            <div className="w-full h-1.5 mt-1 bg-white/15 overflow-hidden">
              <div className="h-full transition-[width] duration-100" style={{ width: `${Math.max(0, Math.min(100, (coopHud.partner.hp / Math.max(1, coopHud.partner.maxHp)) * 100))}%`, backgroundColor: coopHud.partner.downed ? '#d9483b' : '#38bdf8' }} />
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] leading-none tabular-nums">
              <span style={{ color: coopHud.partner.downed ? '#ff8b78' : !coopHud.partner.connected ? '#a9a091' : '#bae6fd' }}>
                {coopHud.partner.downed ? 'DOWNED' : !coopHud.partner.connected ? 'Offline' : `${coopHud.partner.hp} HP`}
              </span>
              <span className="text-[#c7bfb0]">KO {coopHud.partner.kills}</span>
            </div>
          </div>
        )}
      </div>

      {/* Top-Right Utility Controls (sleek unified classic bar with hairline dividers) */}
      <div
        className={`fixed flex items-center pointer-events-auto transition-opacity duration-200 tactical-panel divide-x divide-[#d2b063]/20 ${
          showTouchControls ? 'top-2.5 right-2.5' : 'top-4 right-4'
        }`}
        style={{
          opacity: cinematicActive ? 0 : 1,
          marginTop: 'env(safe-area-inset-top)',
          marginRight: 'env(safe-area-inset-right)',
        }}
      >
        <button
          type="button"
          tabIndex={-1}
          aria-label="Control settings"
          title="Customize Controls"
          data-testid="open-settings-btn"
          onClick={(e) => {
            e.currentTarget.blur();
            onOpenSettings();
          }}
          className={`${showTouchControls ? 'w-10 h-10' : 'w-9 h-9'} flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10 text-[#f3ede0]`}
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.9">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label={showTouchControls ? 'Hide touch controls' : 'Show touch controls'}
          title="Touch Controls"
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleTouch();
          }}
          className={`${showTouchControls ? 'w-10 h-10' : 'w-9 h-9'} flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10`}
          style={{
            color: showTouchControls ? '#dfc17a' : '#f3ede0',
          }}
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.9">
            <rect x="6" y="2" width="12" height="20" rx="2" />
            <line x1="12" y1="18" x2="12" y2="18.01" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
          title="Mute [M]"
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleMute();
          }}
          className={`${showTouchControls ? 'w-10 h-10' : 'w-9 h-9'} flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10`}
          style={{
            color: hud.muted ? '#e05246' : '#f3ede0',
          }}
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.9">
            <path d="M11 5L6 9H2v6h4l5 4V5z" />
            {hud.muted ? (
              <>
                <line x1="22" y1="9" x2="16" y2="15" />
                <line x1="16" y1="9" x2="22" y2="15" />
              </>
            ) : (
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14" />
            )}
          </svg>
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Restart mission"
          title="Restart"
          onClick={(e) => {
            e.currentTarget.blur();
            onRestart();
          }}
          className={`${showTouchControls ? 'w-10 h-10' : 'w-9 h-9'} flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10 text-[#f3ede0]`}
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.9">
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5" />
          </svg>
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Pause game"
          title="Pause [P / Esc]"
          onClick={(e) => {
            e.currentTarget.blur();
            onPause();
          }}
          className={`${showTouchControls ? 'w-10 h-10' : 'w-9 h-9'} flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10 text-[#f3ede0]`}
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor">
            <rect x="6" y="4" width="4" height="16" />
            <rect x="14" y="4" width="4" height="16" />
          </svg>
        </button>
      </div>

      {/* Exact Center Dynamic Crosshair & Hitmarker */}
      {!cinematicActive && (
        <div
          ref={crosshairRef}
          className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
          style={{ '--spread': '10px' } as React.CSSProperties}
          aria-hidden="true"
        >
          <div className="relative w-1 h-1">
            {/* Center dot */}
            <div
              className="absolute left-1/2 top-1/2 w-[3.5px] h-[3.5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#f5efe2]"
              style={{ boxShadow: '0 0 0 1px rgba(10,10,12,0.85)' }}
            />
            {/* 4 dynamic crosshair ticks with dark outline for sharp contrast */}
            <div
              className="absolute left-1/2 w-[2px] h-[9px] -translate-x-1/2 bg-[#f5efe2]"
              style={{
                bottom: 'calc(var(--spread) + 1px)',
                boxShadow: '0 0 0 1px rgba(10,10,12,0.78)',
              }}
            />
            <div
              className="absolute left-1/2 w-[2px] h-[9px] -translate-x-1/2 bg-[#f5efe2]"
              style={{
                top: 'calc(var(--spread) + 1px)',
                boxShadow: '0 0 0 1px rgba(10,10,12,0.78)',
              }}
            />
            <div
              className="absolute top-1/2 h-[2px] w-[9px] -translate-y-1/2 bg-[#f5efe2]"
              style={{
                right: 'calc(var(--spread) + 1px)',
                boxShadow: '0 0 0 1px rgba(10,10,12,0.78)',
              }}
            />
            <div
              className="absolute top-1/2 h-[2px] w-[9px] -translate-y-1/2 bg-[#f5efe2]"
              style={{
                left: 'calc(var(--spread) + 1px)',
                boxShadow: '0 0 0 1px rgba(10,10,12,0.78)',
              }}
            />

            {/* Crisp X Hitmarker */}
            {hud.hitMarkerKind !== 'none' && (
              <svg
                viewBox="0 0 28 28"
                className="w-7 h-7 absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
                fill="none"
                stroke={
                  hud.hitMarkerKind === 'kill'
                    ? '#e0483b'
                    : hud.hitMarkerKind === 'headshot'
                      ? '#f5c25b'
                      : '#f0e9dc'
                }
                strokeWidth="2.6"
              >
                <line x1="4" y1="4" x2="10" y2="10" />
                <line x1="24" y1="4" x2="18" y2="10" />
                <line x1="4" y1="24" x2="10" y2="18" />
                <line x1="24" y1="24" x2="18" y2="18" />
              </svg>
            )}
          </div>
        </div>
      )}

      {/* Sniper Scope Dark Vignette & Precision Mildot Reticle */}
      {!cinematicActive && hud.aiming && hud.weaponId === 'sniper' && (
        <div
          className="fixed inset-0 pointer-events-none flex items-center justify-center"
          data-testid="sniper-scope-overlay"
          aria-hidden="true"
          style={{
            background:
              'radial-gradient(circle at center, transparent 0%, transparent 32%, rgba(6,7,9,0.92) 34%, rgba(4,5,7,0.98) 100%)',
          }}
        >
          <svg viewBox="0 0 240 240" className="w-[62vmin] h-[62vmin]">
            <circle cx="120" cy="120" r="108" fill="none" stroke="rgba(220,210,190,0.45)" strokeWidth="1.5" />
            <line x1="12" y1="120" x2="228" y2="120" stroke="rgba(235,225,205,0.68)" strokeWidth="1" />
            <line x1="120" y1="12" x2="120" y2="228" stroke="rgba(235,225,205,0.68)" strokeWidth="1" />
            {[-48, -32, -16, 16, 32, 48].map((o) => (
              <g key={o} stroke="rgba(235,225,205,0.8)" strokeWidth="1.2">
                <line x1={120 + o} y1="116" x2={120 + o} y2="124" />
                <line x1="116" y1={120 + o} x2="124" y2={120 + o} />
              </g>
            ))}
            <circle cx="120" cy="120" r="2.6" fill="#ff5a45" />
          </svg>
        </div>
      )}

      {/* Contextual Cover / Grab Rifle / Throw Lock Prompts */}
      {!cinematicActive && (
        <div className="fixed left-1/2 top-[63%] -translate-x-1/2 pointer-events-none flex flex-col items-center gap-1.5">
          {hud.aimingShield && (
            <div
              data-testid="wall-aim-banner"
              className="px-3 py-1 text-xs font-semibold uppercase tracking-[0.1em] flex items-center gap-2"
              style={{
                backgroundColor: 'rgba(10, 32, 42, 0.92)',
                borderBottom: '2px solid #5ce1ff',
                color: '#dffbff',
              }}
            >
              <span>Aim Wall · Release to Place</span>
            </div>
          )}

          {hud.aimingThrow && (
            <div
              className="px-3 py-1 text-xs font-semibold uppercase tracking-[0.1em] flex items-center gap-2"
              style={{
                backgroundColor: hud.throwLockedEnemy ? 'rgba(180, 42, 32, 0.9)' : 'rgba(18, 20, 22, 0.88)',
                borderBottom: `2px solid ${hud.throwLockedEnemy ? '#ff8b78' : '#ffd25a'}`,
                color: '#f8f3e8',
              }}
            >
              <span>{hud.throwLockedEnemy ? 'LOCKED — Release to Throw' : 'Aiming Rifle Toss'}</span>
            </div>
          )}

          {hud.nearPickupPrompt && !hud.hasThrowableGun && !showTouchControls && (
            <div
              className="px-3 py-1 text-xs font-medium text-[#f8f3e8] flex items-center gap-2"
              style={{
                backgroundColor: 'rgba(26, 22, 16, 0.9)',
                borderBottom: '2px solid #ffbe42',
              }}
            >
              <span className="font-display font-bold text-[#ffbe42]">E</span>
              <span>Grab Rifle (1-Shot Toss)</span>
            </div>
          )}

          {hud.hasThrowableGun && !hud.aimingThrow && !showTouchControls && (
            <div
              className="px-3 py-1 text-xs font-medium text-[#f8f3e8] flex items-center gap-2"
              style={{
                backgroundColor: 'rgba(26, 22, 16, 0.9)',
                borderBottom: '2px solid #ffbe42',
              }}
            >
              <span className="font-display font-bold text-[#ffbe42]">Q</span>
              <span>Hold to Aim &amp; Throw</span>
            </div>
          )}

          {coopHud?.active && coopHud.myDowned && (
            <div data-testid="coop-downed-banner" className="px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em] flex flex-col items-center gap-1.5 min-w-[240px]" style={{ backgroundColor: 'rgba(130, 26, 20, 0.92)', borderBottom: '2px solid #ff8b78', color: '#fff2ef' }}>
              <span>Downed · Waiting for Teammate to Revive</span>
              {coopHud.myReviveProgress > 0 && (
                <div className="w-full h-1.5 bg-black/35 overflow-hidden">
                  <div className="h-full bg-[#38bdf8]" style={{ width: `${Math.round(coopHud.myReviveProgress * 100)}%` }} />
                </div>
              )}
            </div>
          )}

          {coopHud?.active && coopHud.partner?.canRevive && (!showTouchControls || coopHud.revivingPartner) && (
            <div data-testid="coop-revive-prompt" className="px-3.5 py-1.5 text-xs font-medium text-[#e0f2fe] flex flex-col items-center gap-1 min-w-[200px]" style={{ backgroundColor: 'rgba(10, 32, 46, 0.92)', borderBottom: '2px solid #38bdf8' }}>
              <div className="flex items-center gap-2">
                <span className="font-display font-bold text-[#38bdf8]">E</span>
                <span>{coopHud.revivingPartner ? `Reviving ${coopHud.partner.name}...` : `Hold to Revive ${coopHud.partner.name}`}</span>
              </div>
              {coopHud.revivingPartner && (
                <div className="w-full h-1.5 bg-black/35 overflow-hidden">
                  <div className="h-full bg-[#38bdf8]" style={{ width: `${Math.round(coopHud.revivingProgress * 100)}%` }} />
                </div>
              )}
            </div>
          )}

          {hud.nearCoverPrompt && !showTouchControls && !hud.nearPickupPrompt && !coopHud?.partner?.canRevive && (
            <div className="px-3 py-1 text-xs font-medium text-[#f0e9dc] flex items-center gap-2" style={{ backgroundColor: 'rgba(18, 20, 22, 0.84)', borderBottom: '2px solid #c7a762' }}>
              <span className="font-display font-bold text-[#c7a762]">C</span>
              <span>Take Cover</span>
            </div>
          )}
        </div>
      )}

      {/* Vitality Bar + Cover Status (bottom-left on desktop; compact upper-left below minimap on touch) */}
      <div
        className={`fixed transition-opacity duration-200 ${
          showTouchControls ? 'top-[80px] left-2.5' : 'bottom-4 left-4'
        }`}
        style={{
          opacity: cinematicActive ? 0 : 1,
          paddingLeft: 'env(safe-area-inset-left)',
          paddingTop: showTouchControls ? 'env(safe-area-inset-top)' : undefined,
        }}
      >
        <div
          className={`tactical-panel ${showTouchControls ? 'px-2.5 py-1.5 min-w-[144px]' : 'px-4 py-2.5 min-w-[238px]'}`}
          style={{
            borderBottom: `2px solid ${isLowHp ? '#ff5a3c' : '#d2b063'}`,
            boxShadow: isLowHp
              ? '0 8px 28px rgba(0, 0, 0, 0.48), 0 0 18px rgba(255, 90, 60, 0.42), inset 0 1px 0 rgba(255, 224, 210, 0.12)'
              : undefined,
          }}
        >
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-[10px] uppercase tracking-[0.14em] text-[#c7a762]">
              Vitality
            </span>
            <div className="flex items-baseline gap-1">
              <span
                data-testid="player-hp"
                className={`font-display font-bold leading-none text-[#f0e9dc] tabular-nums ${
                  showTouchControls ? 'text-lg' : 'text-2xl'
                }`}
              >
                {hud.hp}
              </span>
              <span className="text-[10px] text-[#b8b0a1] tabular-nums">/ {hud.maxHp}</span>
            </div>
          </div>
          <div
            className={`relative w-full mt-1 overflow-hidden ${showTouchControls ? 'h-1.5' : 'h-2'}`}
            style={{ backgroundColor: 'rgba(255,255,255,0.12)' }}
          >
            {/* Delayed damage trail */}
            <div
              className="absolute top-0 left-0 h-full"
              style={{
                width: `${ghostPct}%`,
                backgroundColor: '#f2ca70',
              }}
            />
            {/* Live HP */}
            <div
              className="relative h-full"
              style={{
                width: `${hpPct}%`,
                backgroundColor: isLowHp ? '#d9483b' : '#e6e0d2',
              }}
            />
          </div>
          {!showTouchControls ? (
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] leading-none">
              <span
                style={{
                  color:
                    hud.stealthStatus === 'spotted'
                      ? '#e05246'
                      : hud.stealthStatus === 'caution'
                        ? '#f5c25b'
                        : '#8ec99d',
                }}
              >
                {hud.stealthStatus === 'spotted'
                  ? 'Spotted'
                  : hud.stealthStatus === 'caution'
                    ? 'Caution'
                    : 'Hidden'}
                {' · '}
                {hud.dashing
                  ? 'Sliding'
                  : hud.inCover
                    ? hud.peeking
                      ? 'Peeking'
                      : 'Cover'
                    : hud.crouching
                      ? 'Crouched'
                      : hud.sprinting
                        ? 'Sprinting'
                        : hud.aiming
                          ? 'Aiming'
                          : 'Standing'}
              </span>
              <span className="text-[#b8b0a1] flex items-center gap-1.5">
                <span>C Cover</span>
                <span aria-hidden="true">·</span>
                <span>X Crouch</span>
                <span aria-hidden="true">·</span>
                <span style={{ color: hud.dashing ? '#f0c86e' : undefined }}>V Dash</span>
                <span aria-hidden="true">·</span>
                <span style={{ color: hud.shieldsRemaining > 0 ? '#5ce1ff' : '#858078' }}>
                  G Wall ×{hud.shieldsRemaining}
                </span>
              </span>
            </div>
          ) : (
            <div className="mt-1 flex items-center justify-between text-[10px] leading-none">
              <span
                style={{
                  color:
                    hud.stealthStatus === 'spotted'
                      ? '#e05246'
                      : hud.stealthStatus === 'caution'
                        ? '#f5c25b'
                        : '#8ec99d',
                }}
              >
                {hud.stealthStatus === 'spotted'
                  ? 'Spotted'
                  : hud.stealthStatus === 'caution'
                    ? 'Caution'
                    : 'Hidden'}
              </span>
              <span className="text-[#d8bb7a]">
                {hud.inCover ? (hud.peeking ? 'Peeking' : 'Cover') : hud.crouching ? 'Crouched' : ''}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Weapon Selector & Ammo Readout (bottom-right on desktop; compact upper-right below utilities on touch) */}
      <div
        className={`fixed transition-opacity duration-200 ${
          showTouchControls ? 'top-[54px] right-2.5' : 'bottom-4 right-4'
        }`}
        style={{
          opacity: cinematicActive ? 0 : 1,
          paddingRight: 'env(safe-area-inset-right)',
          paddingTop: showTouchControls ? 'env(safe-area-inset-top)' : undefined,
        }}
      >
        <div
          className={`tactical-panel text-right ${showTouchControls ? 'px-2.5 py-1.5 min-w-[116px]' : 'px-4 py-2.5 min-w-[208px]'}`}
          style={{
            borderBottom: '2px solid #d2b063',
          }}
        >
          {!showTouchControls && (
            <div className="flex items-center justify-end gap-2.5 text-[11px] mb-1">
              <span style={{ color: hud.weaponId === hud.primaryWeaponId ? '#c7a762' : '#969086' }}>
                1 {WEAPONS[hud.primaryWeaponId].shortLabel}
              </span>
              <span aria-hidden="true" className="text-[#69655e]">·</span>
              <span style={{ color: hud.weaponId === hud.secondaryWeaponId ? '#c7a762' : '#969086' }}>
                2 {WEAPONS[hud.secondaryWeaponId].shortLabel}
              </span>
            </div>
          )}

          <div className={`text-[#d6cbb6] leading-tight ${showTouchControls ? 'text-[10px]' : 'text-[11px]'}`}>
            {showTouchControls ? WEAPONS[hud.weaponId].shortLabel : hud.weaponName}
          </div>

          <div className="flex items-baseline justify-end gap-1.5 mt-0.5">
            <span
              data-testid="ammo-mag"
              className={`font-display font-bold leading-none tabular-nums ${
                showTouchControls ? 'text-2xl' : 'text-4xl'
              }`}
              style={{ color: hud.ammoInMag === 0 ? '#d9483b' : '#f0e9dc' }}
            >
              {hud.ammoInMag}
            </span>
            <span className="text-xs text-[#a69f92] tabular-nums">/ {hud.reserveAmmo}</span>
          </div>

          {hud.reloading && (
            <div className="w-full h-1 mt-1.5 bg-white/15 overflow-hidden">
              <div
                className="h-full bg-[#c7a762]"
                style={{ width: `${Math.round(hud.reloadProgress * 100)}%` }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Dramatic Cinematic Letterbox Bars (Jeep Insertion Intro & Final Kill-Cam) */}
      <div
        className="killcam-bar fixed top-0 left-0 right-0 h-[11%] bg-[#08090b] border-b border-[#d2b063]/30 flex items-end justify-between px-5 sm:px-14 pb-2"
        style={{ transform: cinematicActive ? 'translateY(0)' : 'translateY(-102%)' }}
        aria-hidden={!cinematicActive}
      >
        <div className="text-[10px] uppercase tracking-[0.26em] text-[#dfc17a]/85 font-semibold">
          {hud.extractActive
            ? 'Mission Accomplished'
            : hud.introActive
              ? 'Operation · Bastion Zero'
              : 'Confirmed Elimination'}
        </div>
        <div className="hidden sm:block text-[10px] uppercase tracking-[0.22em] text-[#cfc5b2]/55">
          {hud.extractActive
            ? 'Airborne Extraction · Sector 04'
            : hud.introActive
              ? 'Tactical Insertion · Live Feed'
              : 'Ballistic Replay'}
        </div>
      </div>
      <div
        className="killcam-bar fixed bottom-0 left-0 right-0 h-[11%] bg-[#08090b] border-t border-[#d2b063]/30 flex items-center justify-between px-5 sm:px-14"
        style={{
          transform: cinematicActive ? 'translateY(0)' : 'translateY(102%)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
        aria-hidden={!cinematicActive}
      >
        <div>
          <div className="font-display text-lg sm:text-3xl font-bold tracking-[0.1em] uppercase text-[#f3ede0] leading-none">
            {hud.extractActive
              ? 'Extraction · Inbound'
              : hud.introActive
                ? 'Sector 04 · Insertion'
                : hud.killCamLabel}
          </div>
          <div className="text-[11px] sm:text-xs uppercase tracking-[0.16em] text-[#dfc17a] mt-1">
            {hud.extractActive
              ? 'Compound Cleared · Exfil Rope'
              : hud.introActive
                ? 'Restricted Desert Compound'
                : hud.killCamDetail}
          </div>
        </div>
        {hud.extractActive ? (
          <button
            type="button"
            data-testid="extract-skip-btn"
            onClick={(e) => {
              e.stopPropagation();
              onSkipExtract?.();
            }}
            className="tactical-btn-primary pointer-events-auto min-h-[36px] px-5 font-display text-xs sm:text-sm font-bold uppercase tracking-[0.16em] cursor-pointer"
          >
            Skip
          </button>
        ) : hud.introActive ? (
          <button
            type="button"
            data-testid="intro-skip-btn"
            onClick={(e) => {
              e.stopPropagation();
              onSkipIntro?.();
            }}
            className="tactical-btn-primary pointer-events-auto min-h-[36px] px-5 font-display text-xs sm:text-sm font-bold uppercase tracking-[0.16em] cursor-pointer"
          >
            Skip
          </button>
        ) : (
          <div className="text-[11px] sm:text-xs uppercase tracking-[0.14em] text-[#cfc5b2]/80">
            {showTouchControls ? 'Tap to continue' : 'Click or Space to continue'}
          </div>
        )}
      </div>
    </div>
  );
});
