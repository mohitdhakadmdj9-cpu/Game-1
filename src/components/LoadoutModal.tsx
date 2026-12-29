import { useState } from 'react';
import { WEAPON_ORDER, WEAPONS } from '../game/mapData';
import { LoadoutSelection, WeaponId } from '../game/types';

interface LoadoutModalProps {
  initialLoadout: LoadoutSelection;
  onSave: (loadout: LoadoutSelection) => void;
  onDeploy?: (loadout: LoadoutSelection) => void;
  onClose: () => void;
}

function WeaponSilhouette({ id }: { id: WeaponId }) {
  if (id === 'smg') {
    return (
      <svg viewBox="0 0 140 46" className="w-28 h-9 text-[#f0e9dc]" fill="currentColor">
        <rect x="24" y="15" width="60" height="11" rx="1.5" />
        <rect x="12" y="18" width="14" height="4" />
        <rect x="10" y="15" width="4" height="13" rx="1" />
        <rect x="84" y="17" width="22" height="5" />
        <rect x="98" y="16" width="10" height="7" rx="1" />
        <path d="M40 26 L47 26 L44 40 L37 40 Z" />
        <path d="M58 26 L65 26 L69 42 L61 42 Z" />
        <rect x="46" y="11" width="14" height="4" rx="1" fill="#c7a762" />
      </svg>
    );
  }
  if (id === 'sniper') {
    return (
      <svg viewBox="0 0 140 46" className="w-32 h-9 text-[#f0e9dc]" fill="currentColor">
        <rect x="8" y="19" width="26" height="10" rx="1.5" />
        <rect x="34" y="17" width="46" height="9" rx="1" />
        <rect x="80" y="19" width="52" height="3.8" />
        <rect x="128" y="17.5" width="7" height="7" rx="1" />
        <path d="M44 26 L50 26 L46 39 L40 39 Z" />
        <rect x="57" y="26" width="12" height="11" rx="1" />
        <rect x="42" y="8" width="38" height="6" rx="2" fill="#c7a762" />
        <rect x="40" y="7" width="6" height="8" rx="1" fill="#c7a762" />
        <rect x="76" y="7" width="7" height="8" rx="1" fill="#c7a762" />
        <rect x="51" y="14" width="3" height="4" fill="#c7a762" />
        <rect x="69" y="14" width="3" height="4" fill="#c7a762" />
      </svg>
    );
  }
  if (id === 'dmr') {
    return (
      <svg viewBox="0 0 140 46" className="w-30 h-9 text-[#f0e9dc]" fill="currentColor">
        <rect x="12" y="18" width="24" height="10" rx="1" />
        <rect x="36" y="16" width="50" height="9.5" rx="1" />
        <rect x="86" y="18.5" width="34" height="4.5" />
        <rect x="118" y="17.5" width="8" height="6.5" rx="1" />
        <path d="M44 25.5 L50 25.5 L47 38 L41 38 Z" />
        <rect x="62" y="25.5" width="10" height="13" rx="1" />
        <rect x="46" y="10" width="26" height="5" rx="1.5" fill="#c7a762" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 140 46" className="w-30 h-9 text-[#f0e9dc]" fill="currentColor">
      <rect x="14" y="17" width="22" height="11" rx="1" />
      <rect x="36" y="15.5" width="44" height="10" rx="1" />
      <rect x="80" y="18" width="28" height="5" />
      <rect x="106" y="17" width="12" height="7" rx="1" />
      <path d="M44 25.5 L50 25.5 L46 38 L40 38 Z" />
      <path d="M62 25.5 L69 25.5 L72 41 L64 41 Z" />
      <rect x="47" y="10.5" width="18" height="5" rx="1" fill="#c7a762" />
    </svg>
  );
}

function getWeaponStats(id: WeaponId) {
  const w = WEAPONS[id];
  const dmgPct = Math.min(100, Math.round((w.damage / 145) * 100));
  const ratePct = Math.min(100, Math.round(((0.95 - Math.min(0.88, w.fireInterval)) / 0.88) * 100));
  const magPct = Math.min(100, Math.round((w.magSize / 36) * 100));
  const roleTag =
    id === 'smg'
      ? 'Rapid CQB'
      : id === 'sniper'
        ? '1-Shot Scope'
        : id === 'dmr'
          ? 'Precision'
          : 'All-Round';
  return { dmgPct, ratePct, magPct, roleTag };
}

export function LoadoutModal({ initialLoadout, onSave, onDeploy, onClose }: LoadoutModalProps) {
  const [loadout, setLoadout] = useState<LoadoutSelection>(initialLoadout);
  const [activeSlot, setActiveSlot] = useState<'primary' | 'secondary'>('primary');

  const handlePickWeapon = (id: WeaponId) => {
    setLoadout((prev) => {
      if (activeSlot === 'primary') {
        if (prev.secondary === id) {
          return { primary: id, secondary: prev.primary };
        }
        return { ...prev, primary: id };
      }
      if (prev.primary === id) {
        return { primary: prev.secondary, secondary: id };
      }
      return { ...prev, secondary: id };
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Select weapon loadout"
      data-testid="loadout-modal"
      className="fixed inset-0 z-40 flex items-center justify-center p-2 sm:p-4 select-none"
      style={{ backgroundColor: 'rgba(10, 11, 13, 0.84)' }}
    >
      <div
        className="w-full max-w-3xl max-h-[94%] flex flex-col overflow-hidden px-3.5 py-2 md:px-6 md:py-4 text-[#f0e9dc]"
        style={{
          backgroundColor: '#16181a',
          border: '1px solid rgba(240, 233, 220, 0.18)',
          borderTop: '3px solid #c7a762',
          boxShadow: '0 24px 64px rgba(0,0,0,0.72)',
        }}
      >
        {/* Pinned Header — always visible even on short/rotated phone screens */}
        <div className="shrink-0 flex items-center justify-between gap-2 pb-1.5 md:pb-2.5 border-b border-white/10">
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-[0.18em] text-[#c7a762] leading-tight">
              Pre-Mission Armory
            </div>
            <h2 className="font-display text-xl md:text-3xl font-bold uppercase tracking-[0.06em] leading-none mt-0.5">
              Loadout
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="loadout-back-btn"
              onClick={onClose}
              className="min-h-[34px] md:min-h-[38px] px-3 md:px-3.5 text-xs font-semibold uppercase tracking-[0.1em] text-[#f0e9dc] bg-white/10 hover:bg-white/18 cursor-pointer"
            >
              Back
            </button>
            <button
              type="button"
              data-testid="loadout-save-btn"
              onClick={() => onSave(loadout)}
              className={`min-h-[34px] md:min-h-[38px] px-3.5 md:px-4 font-display text-sm md:text-base font-bold uppercase tracking-[0.12em] cursor-pointer ${
                onDeploy
                  ? 'bg-white/12 text-[#f0e9dc] border border-[#c7a762]/75 hover:bg-[#c7a762]/25'
                  : 'bg-[#c7a762] text-[#141311] hover:bg-[#d8bb7a]'
              }`}
            >
              {onDeploy ? 'Save' : 'Save Loadout'}
            </button>
            {onDeploy && (
              <button
                type="button"
                data-testid="loadout-confirm-btn"
                onClick={() => onDeploy(loadout)}
                className="min-h-[34px] md:min-h-[38px] px-4 md:px-5 font-display text-sm md:text-base font-bold uppercase tracking-[0.12em] bg-[#c7a762] text-[#141311] hover:bg-[#d8bb7a] cursor-pointer"
              >
                Deploy
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto pt-2 md:pt-3">
          {/* Active Slot Toggle */}
          <div className="grid grid-cols-2 gap-2 mb-2 md:mb-3">
            {(['primary', 'secondary'] as const).map((slot) => {
              const w = WEAPONS[loadout[slot]];
              const selected = activeSlot === slot;
              return (
                <button
                  key={slot}
                  type="button"
                  data-testid={`loadout-slot-${slot}`}
                  onClick={() => setActiveSlot(slot)}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 md:px-3 md:py-2 text-left cursor-pointer transition-colors"
                  style={{
                    backgroundColor: selected ? 'rgba(199, 167, 98, 0.2)' : 'rgba(255,255,255,0.05)',
                    border: `1.5px solid ${selected ? '#c7a762' : 'rgba(240, 233, 220, 0.16)'}`,
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-[9px] md:text-[10px] uppercase tracking-[0.14em] text-[#c7a762] leading-tight">
                      {slot === 'primary' ? 'Slot 1 · Primary' : 'Slot 2 · Secondary'}
                    </div>
                    <div className="font-display text-base md:text-lg font-bold leading-tight truncate">
                      {w.name}
                    </div>
                  </div>
                  <span className="text-[10px] md:text-[11px] font-display font-bold uppercase tracking-[0.08em] px-1.5 py-0.5 bg-black/35 text-[#f0e9dc] shrink-0">
                    {w.shortLabel}
                  </span>
                </button>
              );
            })}
          </div>

          {/* 4 Weapon Cards — always 4 columns in permanent landscape mode */}
          <div className="grid grid-cols-4 gap-2 md:gap-2.5">
            {WEAPON_ORDER.map((id) => {
              const w = WEAPONS[id];
              const stats = getWeaponStats(id);
              const isPrimary = loadout.primary === id;
              const isSecondary = loadout.secondary === id;
              const isSelected = activeSlot === 'primary' ? isPrimary : isSecondary;

              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`loadout-weapon-${id}`}
                  onClick={() => handlePickWeapon(id)}
                  className="flex flex-col justify-between p-2 md:p-3 text-left cursor-pointer transition-colors min-w-0"
                  style={{
                    backgroundColor: isSelected
                      ? 'rgba(199, 167, 98, 0.16)'
                      : isPrimary || isSecondary
                        ? 'rgba(255, 255, 255, 0.08)'
                        : 'rgba(255, 255, 255, 0.03)',
                    border: `1.5px solid ${
                      isSelected
                        ? '#c7a762'
                        : isPrimary || isSecondary
                          ? 'rgba(199, 167, 98, 0.5)'
                          : 'rgba(240, 233, 220, 0.14)'
                    }`,
                  }}
                >
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span className="text-[9px] md:text-[10px] uppercase tracking-[0.08em] text-[#b8b0a1] truncate">
                        {stats.roleTag}
                      </span>
                      {(isPrimary || isSecondary) && (
                        <span
                          className="text-[9px] md:text-[10px] font-display font-bold uppercase px-1.5 py-0.5 leading-none shrink-0"
                          style={{
                            backgroundColor: '#c7a762',
                            color: '#141311',
                          }}
                        >
                          {isPrimary ? '1' : '2'}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-center py-0.5 md:py-1 bg-black/25 mb-1.5 overflow-hidden">
                      <div className="scale-90 md:scale-100 origin-center">
                        <WeaponSilhouette id={id} />
                      </div>
                    </div>

                    <div className="font-display text-sm md:text-lg font-bold leading-tight text-[#f0e9dc]">
                      {w.shortLabel}
                    </div>
                    <div className="text-[10px] md:text-[11px] text-[#bdb4a3] leading-tight truncate mb-1.5">
                      {w.name}
                    </div>
                  </div>

                  {/* Compact Stat Bars */}
                  <div className="space-y-0.5 md:space-y-1 text-[9px] md:text-[10px] text-[#b8b0a1]">
                    <div className="flex items-center gap-1">
                      <span className="w-7 md:w-8 shrink-0">DMG</span>
                      <div className="flex-1 h-1 bg-white/12 overflow-hidden">
                        <div className="h-full bg-[#e0b861]" style={{ width: `${stats.dmgPct}%` }} />
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="w-7 md:w-8 shrink-0">ROF</span>
                      <div className="flex-1 h-1 bg-white/12 overflow-hidden">
                        <div className="h-full bg-[#d8d0c0]" style={{ width: `${stats.ratePct}%` }} />
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="w-7 md:w-8 shrink-0">MAG</span>
                      <div className="flex-1 h-1 bg-white/12 overflow-hidden">
                        <div className="h-full bg-[#8ec99d]" style={{ width: `${stats.magPct}%` }} />
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
