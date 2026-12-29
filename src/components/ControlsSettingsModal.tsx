import { PointerEvent, useRef, useState } from 'react';
import {
  clampButtonLayout,
  cloneControlSettings,
  CONTROL_BUTTON_IDS,
  CONTROL_BUTTON_META,
  ControlButtonId,
  ControlPresetId,
  ControlSettings,
  createPresetSettings,
} from '../game/controlSettings';
import { mapScreenPointToStagePct } from '../game/rules';

interface ControlsSettingsModalProps {
  initialSettings: ControlSettings;
  landscapeRotated?: boolean;
  onSave: (next: ControlSettings) => void;
  onCancel: () => void;
  onPreviewSfx?: (vol: number) => void;
  onPreviewWin?: (vol: number) => void;
  onStopPreviewWin?: () => void;
}

function ButtonGlyph({ id }: { id: ControlButtonId }) {
  switch (id) {
    case 'joystick':
      return (
        <div
          className="rounded-full"
          style={{
            width: '46px',
            height: '46px',
            backgroundColor: 'rgba(240, 233, 220, 0.78)',
            border: '2px solid rgba(18, 20, 22, 0.85)',
          }}
        />
      );
    case 'fire':
      return (
        <svg viewBox="0 0 24 24" className="w-8 h-8" fill="none" stroke="currentColor" strokeWidth="2.1">
          <circle cx="12" cy="12" r="4" fill="currentColor" />
          <path d="M12 1.5v4.2M12 18.3v4.2M1.5 12h4.2M18.3 12h4.2" strokeLinecap="round" />
        </svg>
      );
    case 'leftFire':
      return (
        <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2.1">
          <circle cx="12" cy="12" r="4" fill="currentColor" />
          <path d="M12 2.2v3.6M12 18.2v3.6M2.2 12h3.6M18.2 12h3.6" strokeLinecap="round" />
        </svg>
      );
    case 'jump':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.2">
          <polyline points="6 15 12 9 18 15" />
        </svg>
      );
    case 'reload':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M21 12a9 9 0 1 1-2.64-6.36" />
          <polyline points="21 3 21 9 15 9" />
        </svg>
      );
    case 'swap':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M16 3l4 4-4 4" />
          <path d="M20 7H4" />
          <path d="M8 21l-4-4 4-4" />
          <path d="M4 17h16" />
        </svg>
      );
    case 'cover':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.1">
          <path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z" />
        </svg>
      );
    case 'crouch':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="13" cy="6" r="2.2" />
          <path d="M9.5 11.5l3.5-1.5 2.8 3.2-2.8 2.3" />
          <path d="M9.5 11.5l-2 4.5 3.5 3" />
          <path d="M13 15.5l4.2 3.5" />
        </svg>
      );
    case 'shield':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="#5ce1ff" strokeWidth="2.1" strokeLinejoin="round">
          <path d="M4 9c5-2.6 11-2.6 16 0v9c-5-1.8-11-1.8-16 0V9z" />
          <line x1="9.3" y1="7.8" x2="9.3" y2="17" />
          <line x1="14.7" y1="7.8" x2="14.7" y2="17" />
        </svg>
      );
    case 'dash':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="#f7dc96" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 17l5-5-5-5" />
          <path d="M12 17l5-5-5-5" />
          <line x1="19" y1="19" x2="22" y2="19" />
        </svg>
      );
    case 'aim':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="7" />
          <line x1="12" y1="2" x2="12" y2="6" />
          <line x1="12" y1="18" x2="12" y2="22" />
          <line x1="2" y1="12" x2="6" y2="12" />
          <line x1="18" y1="12" x2="22" y2="12" />
        </svg>
      );
  }
}

export function ControlsSettingsModal({
  initialSettings,
  landscapeRotated = false,
  onSave,
  onCancel,
  onPreviewSfx,
  onPreviewWin,
  onStopPreviewWin,
}: ControlsSettingsModalProps) {
  const [draft, setDraft] = useState<ControlSettings>(() => cloneControlSettings(initialSettings));
  const [selectedId, setSelectedId] = useState<ControlButtonId>('fire');
  const [dockBottom, setDockBottom] = useState(false);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragPointerId = useRef<number | null>(null);
  const dragTargetId = useRef<ControlButtonId | null>(null);

  const selectedLayout = draft.buttons[selectedId];
  const selectedMeta = CONTROL_BUTTON_META[selectedId];

  const handleBtnDown = (id: ControlButtonId, e: PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setSelectedId(id);
    dragPointerId.current = e.pointerId;
    dragTargetId.current = id;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback for synthetic events / WebView race conditions
    }
  };

  const handleBtnMove = (id: ControlButtonId, e: PointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== dragPointerId.current || dragTargetId.current !== id) return;
    e.stopPropagation();
    const root = canvasRef.current;
    if (!root) return;
    const rect = root.getBoundingClientRect();
    const mapped = mapScreenPointToStagePct(e.clientX, e.clientY, rect, landscapeRotated);
    const pctX = mapped.x;
    const pctY = mapped.y;

    setDraft((prev) => ({
      ...prev,
      preset: 'custom',
      buttons: {
        ...prev.buttons,
        [id]: clampButtonLayout(id, {
          ...prev.buttons[id],
          x: pctX,
          y: pctY,
        }),
      },
    }));
  };

  const handleBtnUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== dragPointerId.current) return;
    e.stopPropagation();
    dragPointerId.current = null;
    dragTargetId.current = null;
  };

  const updateSelected = (patch: Partial<{ scale: number; opacity: number }>) => {
    setDraft((prev) => ({
      ...prev,
      preset: 'custom',
      buttons: {
        ...prev.buttons,
        [selectedId]: clampButtonLayout(selectedId, {
          ...prev.buttons[selectedId],
          ...patch,
        }),
      },
    }));
  };

  const handlePreset = (preset: ControlPresetId) => {
    setDraft((prev) => {
      const next = createPresetSettings(preset);
      next.aimSensitivity = prev.aimSensitivity;
      next.adsSensitivity = prev.adsSensitivity;
      next.fireAimSensitivity = prev.fireAimSensitivity;
      next.sfxVolume = prev.sfxVolume;
      next.winSoundVolume = prev.winSoundVolume;
      next.floatingFire = prev.floatingFire;
      return next;
    });
  };

  const handleReset = () => {
    setDraft(createPresetSettings('default'));
  };

  return (
    <div
      ref={canvasRef}
      role="dialog"
      aria-modal="true"
      aria-label="Customize button layout"
      data-testid="controls-settings-modal"
      className="fixed inset-0 z-50 overflow-hidden select-none"
      style={{
        backgroundColor: 'rgba(12, 14, 16, 0.78)',
        backgroundImage:
          'linear-gradient(rgba(240, 233, 220, 0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(240, 233, 220, 0.06) 1px, transparent 1px)',
        backgroundSize: '48px 48px',
        touchAction: 'none',
      }}
    >
      {/* Center crosshair reference marker */}
      <div
        aria-hidden="true"
        className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none opacity-30"
      >
        <div className="w-8 h-8 rounded-full border border-dashed border-[#c7a762]" />
      </div>

      {/* Live draggable buttons rendered at exact real-game percentages */}
      {CONTROL_BUTTON_IDS.map((id) => {
        const b = draft.buttons[id];
        const meta = CONTROL_BUTTON_META[id];
        const isSelected = id === selectedId;
        const isFire = id === 'fire' || id === 'leftFire';
        const isJoy = id === 'joystick';

        return (
          <button
            key={id}
            type="button"
            data-testid={`editor-btn-${id}`}
            aria-label={`Drag ${meta.label}`}
            onPointerDown={(e) => handleBtnDown(id, e)}
            onPointerMove={(e) => handleBtnMove(id, e)}
            onPointerUp={handleBtnUp}
            onPointerCancel={handleBtnUp}
            className="fixed rounded-full flex items-center justify-center cursor-grab active:cursor-grabbing"
            style={{
              left: `${b.x}%`,
              top: `${b.y}%`,
              width: `${meta.baseSize}px`,
              height: `${meta.baseSize}px`,
              opacity: b.opacity,
              transform: `translate(-50%, -50%) scale(${b.scale})`,
              backgroundColor: isFire
                ? 'rgba(196, 58, 46, 0.88)'
                : isJoy
                  ? 'rgba(20, 22, 24, 0.46)'
                  : 'rgba(18, 20, 22, 0.8)',
              border: isSelected
                ? '2.5px solid #f5d27a'
                : isFire
                  ? '2.5px solid #f0e9dc'
                  : '1.5px solid rgba(240, 233, 220, 0.48)',
              boxShadow: isSelected
                ? '0 0 0 5px rgba(245, 210, 122, 0.28), 0 8px 24px rgba(0,0,0,0.55)'
                : '0 6px 18px rgba(0,0,0,0.45)',
              color: '#f8f4ea',
              touchAction: 'none',
            }}
          >
            <ButtonGlyph id={id} />
            <span
              className="absolute -top-5 left-1/2 -translate-x-1/2 px-1.5 py-0.5 text-[10px] font-display font-bold tracking-[0.08em] whitespace-nowrap pointer-events-none"
              style={{
                backgroundColor: isSelected ? '#c7a762' : 'rgba(18, 20, 22, 0.9)',
                color: isSelected ? '#141311' : '#f0e9dc',
              }}
            >
              {meta.shortLabel}
            </span>
          </button>
        );
      })}

      {/* Compact dockable inspector bar (keeps buttons unobstructed in both landscape & portrait) */}
      <div
        className={`fixed left-1/2 -translate-x-1/2 z-10 w-[min(96%,680px)] px-3.5 py-2.5 text-[#f0e9dc] ${
          dockBottom ? 'bottom-3' : 'top-3'
        }`}
        style={{
          backgroundColor: 'rgba(20, 22, 25, 0.95)',
          border: '1px solid rgba(240, 233, 220, 0.2)',
          borderTop: '2.5px solid #c7a762',
          boxShadow: '0 14px 40px rgba(0,0,0,0.6)',
          marginTop: dockBottom ? undefined : 'env(safe-area-inset-top)',
          marginBottom: dockBottom ? 'env(safe-area-inset-bottom)' : undefined,
        }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* Row 1: Title, Selected Label, Dock toggle, Cancel & Save */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-display text-base sm:text-lg font-bold uppercase tracking-[0.08em] text-[#f0e9dc]">
              Controls Editor
            </span>
            <span className="text-[11px] uppercase tracking-[0.1em] text-[#c7a762] truncate">
              · {selectedMeta.label}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDockBottom((v) => !v)}
              className="min-h-[34px] px-2.5 text-[11px] uppercase tracking-[0.08em] text-[#d6cbb6] bg-white/8 hover:bg-white/15 cursor-pointer"
            >
              {dockBottom ? 'Dock Top' : 'Dock Bottom'}
            </button>
            <button
              type="button"
              onClick={() => {
                onStopPreviewWin?.();
                onCancel();
              }}
              className="min-h-[34px] px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#ddd4c3] bg-white/10 hover:bg-white/18 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="save-controls-btn"
              onClick={() => {
                onStopPreviewWin?.();
                onSave(draft);
              }}
              className="min-h-[34px] px-4 font-display text-sm font-bold uppercase tracking-[0.1em] bg-[#c7a762] text-[#141311] hover:bg-[#d8bb7a] cursor-pointer"
            >
              Save
            </button>
          </div>
        </div>

        {/* Row 2: Selected button sliders */}
        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 py-2 text-[11px]">
          <label className="flex items-center gap-2">
            <span className="w-11 uppercase tracking-[0.08em] text-[#cfc5b2] shrink-0">Size</span>
            <input
              type="range"
              aria-label="Selected button size"
              min={65}
              max={155}
              step={1}
              value={Math.round(selectedLayout.scale * 100)}
              onChange={(e) => updateSelected({ scale: Number(e.target.value) / 100 })}
              className="w-full accent-[#c7a762] cursor-pointer"
            />
            <span className="w-9 text-right tabular-nums text-[#f0e9dc]">
              {Math.round(selectedLayout.scale * 100)}%
            </span>
          </label>

          <label className="flex items-center gap-2">
            <span className="w-11 uppercase tracking-[0.08em] text-[#cfc5b2] shrink-0">Alpha</span>
            <input
              type="range"
              aria-label="Selected button opacity"
              min={30}
              max={100}
              step={1}
              value={Math.round(selectedLayout.opacity * 100)}
              onChange={(e) => updateSelected({ opacity: Number(e.target.value) / 100 })}
              className="w-full accent-[#c7a762] cursor-pointer"
            />
            <span className="w-9 text-right tabular-nums text-[#f0e9dc]">
              {Math.round(selectedLayout.opacity * 100)}%
            </span>
          </label>
        </div>

        {/* Row 2b: Look, ADS & Fire-Aim Sensitivity Sliders */}
        <div className="grid grid-cols-3 gap-x-3 gap-y-1.5 pb-2 border-b border-white/8 text-[11px]">
          <label className="flex items-center gap-1.5">
            <span className="w-9 uppercase tracking-[0.06em] text-[#c7a762] shrink-0">Look</span>
            <input
              type="range"
              data-testid="slider-look-sens"
              aria-label="Look sensitivity"
              min={30}
              max={250}
              step={5}
              value={Math.round(draft.aimSensitivity * 100)}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  aimSensitivity: Math.round((Number(e.target.value) / 100) * 100) / 100,
                }))
              }
              className="w-full accent-[#c7a762] cursor-pointer"
            />
            <span className="w-8 text-right tabular-nums text-[#f0e9dc]">
              {draft.aimSensitivity.toFixed(1)}x
            </span>
          </label>

          <label className="flex items-center gap-1.5">
            <span className="w-9 uppercase tracking-[0.06em] text-[#c7a762] shrink-0">ADS</span>
            <input
              type="range"
              data-testid="slider-ads-sens"
              aria-label="ADS sensitivity"
              min={20}
              max={200}
              step={5}
              value={Math.round(draft.adsSensitivity * 100)}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  adsSensitivity: Math.round((Number(e.target.value) / 100) * 100) / 100,
                }))
              }
              className="w-full accent-[#c7a762] cursor-pointer"
            />
            <span className="w-8 text-right tabular-nums text-[#f0e9dc]">
              {draft.adsSensitivity.toFixed(1)}x
            </span>
          </label>

          <label className="flex items-center gap-1.5">
            <span className="w-9 uppercase tracking-[0.06em] text-[#c7a762] shrink-0">Fire</span>
            <input
              type="range"
              data-testid="slider-fire-sens"
              aria-label="Fire button aim sensitivity"
              min={30}
              max={250}
              step={5}
              value={Math.round(draft.fireAimSensitivity * 100)}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  fireAimSensitivity: Math.round((Number(e.target.value) / 100) * 100) / 100,
                }))
              }
              className="w-full accent-[#c7a762] cursor-pointer"
            />
            <span className="w-8 text-right tabular-nums text-[#f0e9dc]">
              {draft.fireAimSensitivity.toFixed(1)}x
            </span>
          </label>
        </div>

        {/* Row 2c: Game Sound (SFX) & Win Sound (Victory Voice) Volume Sliders */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 py-2 border-b border-white/8 text-[11px]">
          <div className="flex items-center gap-2">
            <span className="w-[70px] whitespace-nowrap uppercase tracking-[0.06em] text-[#c7a762] shrink-0">Game SFX</span>
            <input
              type="range"
              data-testid="slider-sfx-volume"
              aria-label="Game sound volume"
              min={0}
              max={100}
              step={1}
              value={Math.round(draft.sfxVolume * 100)}
              onChange={(e) => {
                const next = Math.round(Number(e.target.value)) / 100;
                setDraft((prev) => ({ ...prev, sfxVolume: next }));
              }}
              onPointerUp={(e) => onPreviewSfx?.(Math.round(Number(e.currentTarget.value)) / 100)}
              className="w-full accent-[#c7a762] cursor-pointer"
            />
            <span className="w-9 text-right tabular-nums text-[#f0e9dc] shrink-0">
              {Math.round(draft.sfxVolume * 100)}%
            </span>
            <button
              type="button"
              data-testid="test-sfx-btn"
              aria-label="Test game sound"
              onClick={() => onPreviewSfx?.(draft.sfxVolume)}
              className="min-w-[34px] h-[24px] px-1.5 text-[10px] uppercase tracking-[0.06em] text-[#f0e9dc] bg-white/10 hover:bg-white/20 cursor-pointer shrink-0"
            >
              Test
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span className="w-[70px] whitespace-nowrap uppercase tracking-[0.06em] text-[#c7a762] shrink-0">Win Sound</span>
            <input
              type="range"
              data-testid="slider-win-volume"
              aria-label="Win sound volume"
              min={0}
              max={100}
              step={1}
              value={Math.round(draft.winSoundVolume * 100)}
              onChange={(e) => {
                const next = Math.round(Number(e.target.value)) / 100;
                setDraft((prev) => ({ ...prev, winSoundVolume: next }));
              }}
              onPointerUp={(e) => onPreviewWin?.(Math.round(Number(e.currentTarget.value)) / 100)}
              className="w-full accent-[#c7a762] cursor-pointer"
            />
            <span className="w-9 text-right tabular-nums text-[#f0e9dc] shrink-0">
              {Math.round(draft.winSoundVolume * 100)}%
            </span>
            <button
              type="button"
              data-testid="test-win-btn"
              aria-label="Test win sound"
              onClick={() => onPreviewWin?.(draft.winSoundVolume)}
              className="min-w-[34px] h-[24px] px-1.5 text-[10px] uppercase tracking-[0.06em] text-[#f0e9dc] bg-white/10 hover:bg-white/20 cursor-pointer shrink-0"
            >
              Test
            </button>
          </div>
        </div>

        {/* Row 3: Floating Fire toggle + Presets + Reset */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-white/10 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['default', 'leftHanded', 'compact'] as ControlPresetId[]).map((presetId) => {
              const active = draft.preset === presetId;
              const label =
                presetId === 'default'
                  ? 'Default'
                  : presetId === 'leftHanded'
                    ? 'Left-Handed'
                    : 'Compact';
              return (
                <button
                  key={presetId}
                  type="button"
                  data-testid={`preset-${presetId}`}
                  onClick={() => handlePreset(presetId)}
                  className="min-h-[30px] px-2.5 uppercase tracking-[0.08em] cursor-pointer transition-colors"
                  style={{
                    backgroundColor: active ? 'rgba(199, 167, 98, 0.28)' : 'rgba(255,255,255,0.08)',
                    border: `1px solid ${active ? '#c7a762' : 'rgba(240, 233, 220, 0.16)'}`,
                    color: active ? '#f5d27a' : '#d6cbb6',
                  }}
                >
                  {label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={handleReset}
              className="min-h-[30px] px-2.5 uppercase tracking-[0.08em] text-[#e08f83] bg-white/6 hover:bg-white/14 cursor-pointer"
            >
              Reset
            </button>
          </div>

          <button
            type="button"
            data-testid="toggle-floating-fire"
            aria-pressed={draft.floatingFire}
            onClick={() => setDraft((prev) => ({ ...prev, floatingFire: !prev.floatingFire }))}
            className="min-h-[30px] px-2.5 uppercase tracking-[0.08em] flex items-center gap-1.5 cursor-pointer"
            style={{
              backgroundColor: draft.floatingFire
                ? 'rgba(199, 167, 98, 0.24)'
                : 'rgba(255,255,255,0.06)',
              border: `1px solid ${draft.floatingFire ? '#c7a762' : 'rgba(240, 233, 220, 0.18)'}`,
              color: draft.floatingFire ? '#f5d27a' : '#b8b0a1',
            }}
          >
            <span>Floating Fire</span>
            <span className="font-bold">{draft.floatingFire ? 'ON' : 'OFF'}</span>
          </button>
        </div>
      </div>

      {/* Helpful bottom whisper */}
      <div className="fixed bottom-2 left-1/2 -translate-x-1/2 pointer-events-none text-[11px] text-[#ddd4c3]/80 hud-text-shadow whitespace-nowrap">
        Tap any button to adjust size &amp; opacity · Drag anywhere to reposition
      </div>
    </div>
  );
}
