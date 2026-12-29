import { memo, PointerEvent, useEffect, useRef, useState } from 'react';
import { ControlSettings } from '../game/controlSettings';
import { WEAPONS } from '../game/mapData';
import { mapScreenDeltaToStage } from '../game/rules';
import { WeaponId } from '../game/types';

interface TouchControlsProps {
  settings: ControlSettings;
  landscapeRotated?: boolean;
  inCover: boolean;
  crouching: boolean;
  aiming: boolean;
  dashing: boolean;
  dashCooldownRatio: number;
  nearCoverPrompt: boolean;
  weaponId: WeaponId;
  primaryWeaponId: WeaponId;
  secondaryWeaponId: WeaponId;
  shieldsRemaining: number;
  aimingShield: boolean;
  hasThrowableGun: boolean;
  nearPickupPrompt: boolean;
  aimingThrow: boolean;
  canRevivePartner?: boolean;
  revivingPartner?: boolean;
  reviveProgress?: number;
  killCamActive: boolean;
  introActive: boolean;
  extractActive?: boolean;
  onMove: (right: number, forward: number) => void;
  onLook: (dx: number, dy: number) => void;
  onFire: (active: boolean) => void;
  onToggleAim: () => void;
  onCover: () => void;
  onCrouch: () => void;
  onJump: () => void;
  onDash: () => void;
  onReload: () => void;
  onShieldAim: (active: boolean) => void;
  onShieldCancel: () => void;
  onSwitchWeapon: () => void;
  onPickupGun: () => void;
  onThrowAim: (active: boolean) => void;
  onRevive?: (active: boolean) => void;
  onSkipKillCam: () => void;
  onSkipIntro: () => void;
  onSkipExtract?: () => void;
}

const JOY_RADIUS = 44;
// Visual float limits from the resting anchor (camera aim itself uses full unclamped drag deltas)
const FIRE_FLOAT_MIN_X = -96;
const FIRE_FLOAT_MAX_X = 28;
const FIRE_FLOAT_MIN_Y = -88;
const FIRE_FLOAT_MAX_Y = 24;
// Gentle acceleration curve multiplier for crisp micro-aiming AND fast target snaps
const FIRE_AIM_GAIN = 1.65;

export const TouchControls = memo(function TouchControls({
  settings,
  landscapeRotated = false,
  inCover,
  crouching,
  aiming,
  dashing,
  dashCooldownRatio,
  nearCoverPrompt,
  weaponId,
  primaryWeaponId,
  secondaryWeaponId,
  shieldsRemaining,
  aimingShield,
  hasThrowableGun,
  nearPickupPrompt,
  aimingThrow,
  canRevivePartner = false,
  revivingPartner = false,
  reviveProgress = 0,
  killCamActive,
  introActive,
  extractActive = false,
  onMove,
  onLook,
  onFire,
  onToggleAim,
  onCover,
  onCrouch,
  onJump,
  onDash,
  onReload,
  onShieldAim,
  onShieldCancel,
  onSwitchWeapon,
  onPickupGun,
  onThrowAim,
  onRevive,
  onSkipKillCam,
  onSkipIntro,
  onSkipExtract,
}: TouchControlsProps) {
  const [joyActive, setJoyActive] = useState(false);
  const [sprintLocked, setSprintLocked] = useState(false);
  const [sprintLockZone, setSprintLockZone] = useState<'hidden' | 'ready' | 'armed'>('hidden');
  const [fireHeld, setFireHeld] = useState(false);
  const [leftFireHeld, setLeftFireHeld] = useState(false);
  const [shieldPressed, setShieldPressed] = useState(false);
  const [shieldCancelHover, setShieldCancelHover] = useState(false);
  const [dashPressed, setDashPressed] = useState(false);

  const joyKnobRef = useRef<HTMLDivElement | null>(null);
  const joyPointerId = useRef<number | null>(null);
  const joyOrigin = useRef({ x: 0, y: 0 });
  const joyScaleRef = useRef(1);
  const sprintLockedRef = useRef(false);
  const sprintLockArmedRef = useRef(false);
  const lookPointerId = useRef<number | null>(null);
  const lookLast = useRef({ x: 0, y: 0 });

  // Floating aim-and-fire button refs (updated directly via DOM transform for 60/120fps zero-jank response)
  const fireBtnRef = useRef<HTMLButtonElement | null>(null);
  const fireHaloRef = useRef<HTMLDivElement | null>(null);
  const firePointerId = useRef<number | null>(null);
  const rightFireHeldRef = useRef(false);
  const fireStart = useRef({ x: 0, y: 0 });
  const fireLast = useRef({ x: 0, y: 0 });

  // Fixed secondary Left Fire button (Free Fire-style above joystick)
  const leftFirePointerId = useRef<number | null>(null);
  const leftFireHeldRef = useRef(false);

  // Portable wall ("Gloo Wall") hold-to-aim & release-to-place refs
  const shieldPointerId = useRef<number | null>(null);
  const shieldLast = useRef({ x: 0, y: 0 });
  const shieldCancelBtnRef = useRef<HTMLDivElement | null>(null);

  const emitCombinedFire = () => {
    onFire(rightFireHeldRef.current || leftFireHeldRef.current);
  };

  const setKnobTransform = (ox: number, oy: number) => {
    const knob = joyKnobRef.current;
    if (knob) {
      knob.style.transform = `translate3d(${ox}px, ${oy}px, 0)`;
    }
  };

  const cancelSprintLock = () => {
    if (sprintLockedRef.current || sprintLockArmedRef.current) {
      sprintLockedRef.current = false;
      sprintLockArmedRef.current = false;
      setSprintLocked(false);
      setSprintLockZone('hidden');
    }
  };

  const finalizeJoystickRelease = () => {
    const armLock = sprintLockArmedRef.current;
    joyPointerId.current = null;
    sprintLockArmedRef.current = false;
    setJoyActive(false);
    setSprintLockZone('hidden');
    setKnobTransform(0, 0);
    if (armLock) {
      sprintLockedRef.current = true;
      setSprintLocked(true);
      onMove(0, 1);
    } else {
      sprintLockedRef.current = false;
      setSprintLocked(false);
      onMove(0, 0);
    }
  };

  const resetJoystick = (keepSprintLock = false) => {
    joyPointerId.current = null;
    sprintLockArmedRef.current = false;
    setJoyActive(false);
    setSprintLockZone('hidden');
    setKnobTransform(0, 0);
    if (!keepSprintLock) {
      sprintLockedRef.current = false;
      setSprintLocked(false);
      onMove(0, 0);
    }
  };

  const resetLook = () => {
    lookPointerId.current = null;
  };

  const resetFireVisuals = () => {
    const btn = fireBtnRef.current;
    const s = settings.buttons.fire.scale;
    if (btn) {
      btn.style.transition =
        'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), background-color 120ms ease-out, box-shadow 140ms ease-out';
      btn.style.transform = `translate3d(-50%, -50%, 0) scale(${s})`;
    }
    const halo = fireHaloRef.current;
    if (halo) {
      halo.style.transition =
        'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease-out';
      halo.style.transform = `translate3d(-50%, -50%, 0) scale(${s})`;
      halo.style.opacity = '0.32';
    }
  };

  const resetFire = () => {
    firePointerId.current = null;
    rightFireHeldRef.current = false;
    setFireHeld(false);
    emitCombinedFire();
    resetFireVisuals();
  };

  const resetLeftFire = () => {
    leftFirePointerId.current = null;
    leftFireHeldRef.current = false;
    setLeftFireHeld(false);
    emitCombinedFire();
  };

  const isOverShieldCancel = (clientX: number, clientY: number): boolean => {
    const el = shieldCancelBtnRef.current;
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const pad = 16;
    return (
      clientX >= rect.left - pad &&
      clientX <= rect.right + pad &&
      clientY >= rect.top - pad &&
      clientY <= rect.bottom + pad
    );
  };

  // Global safety net: release joystick/look/fire/wall-aim if pointer lifts outside target, capture drops, tab hides, or window blurs
  useEffect(() => {
    const onWinPointerEnd = (e: globalThis.PointerEvent) => {
      if (joyPointerId.current !== null && e.pointerId === joyPointerId.current) {
        finalizeJoystickRelease();
      }
      if (lookPointerId.current !== null && e.pointerId === lookPointerId.current) {
        lookPointerId.current = null;
      }
      if (firePointerId.current !== null && e.pointerId === firePointerId.current) {
        firePointerId.current = null;
        rightFireHeldRef.current = false;
        setFireHeld(false);
        onFire(leftFireHeldRef.current);
        resetFireVisuals();
      }
      if (leftFirePointerId.current !== null && e.pointerId === leftFirePointerId.current) {
        leftFirePointerId.current = null;
        leftFireHeldRef.current = false;
        setLeftFireHeld(false);
        onFire(rightFireHeldRef.current);
      }
      if (shieldPointerId.current !== null && e.pointerId === shieldPointerId.current) {
        shieldPointerId.current = null;
        setShieldPressed(false);
        setShieldCancelHover(false);
        if (isOverShieldCancel(e.clientX, e.clientY)) {
          onShieldCancel();
        } else {
          onShieldAim(false);
        }
      }
    };

    const onResetHeldPointers = (clearAutoSprint: boolean) => {
      if (joyPointerId.current !== null) {
        if (clearAutoSprint) {
          joyPointerId.current = null;
          sprintLockArmedRef.current = false;
          sprintLockedRef.current = false;
          setJoyActive(false);
          setSprintLocked(false);
          setSprintLockZone('hidden');
          setKnobTransform(0, 0);
          onMove(0, 0);
        } else {
          finalizeJoystickRelease();
        }
      } else if (clearAutoSprint && sprintLockedRef.current) {
        sprintLockedRef.current = false;
        setSprintLocked(false);
        setSprintLockZone('hidden');
        onMove(0, 0);
      }
      lookPointerId.current = null;
      if (firePointerId.current !== null || rightFireHeldRef.current) {
        firePointerId.current = null;
        rightFireHeldRef.current = false;
        setFireHeld(false);
        resetFireVisuals();
      }
      if (leftFirePointerId.current !== null || leftFireHeldRef.current) {
        leftFirePointerId.current = null;
        leftFireHeldRef.current = false;
        setLeftFireHeld(false);
      }
      onFire(false);
      if (shieldPointerId.current !== null) {
        shieldPointerId.current = null;
        setShieldPressed(false);
        setShieldCancelHover(false);
        onShieldCancel();
      }
    };

    const onResetAll = () => onResetHeldPointers(true);

    const onVisibility = () => {
      if (document.hidden) onResetHeldPointers(true);
    };

    const onTouchEndFallback = (e: TouchEvent) => {
      if (e.touches.length === 0) {
        // Release stuck active pointers without accidentally canceling an engaged Sprint Lock
        onResetHeldPointers(false);
      }
    };

    window.addEventListener('pointerup', onWinPointerEnd, true);
    window.addEventListener('pointercancel', onWinPointerEnd, true);
    window.addEventListener('touchend', onTouchEndFallback, { passive: true, capture: true });
    window.addEventListener('touchcancel', onTouchEndFallback, { passive: true, capture: true });
    window.addEventListener('blur', onResetAll);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pointerup', onWinPointerEnd, true);
      window.removeEventListener('pointercancel', onWinPointerEnd, true);
      window.removeEventListener('touchend', onTouchEndFallback, true);
      window.removeEventListener('touchcancel', onTouchEndFallback, true);
      window.removeEventListener('blur', onResetAll);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [onFire, onMove, onShieldAim, onShieldCancel, settings.buttons.fire.scale]);

  // Cancel sprint lock automatically when entering ADS, crouch, or cover
  useEffect(() => {
    if ((aiming || crouching || inCover) && sprintLockedRef.current) {
      cancelSprintLock();
      if (joyPointerId.current === null) {
        onMove(0, 0);
      }
    }
  }, [aiming, crouching, inCover, onMove]);

  // Always clear stuck joystick, look, fire, AND wall-aim state whenever intro/kill-cam starts or TouchControls unmounts
  const cinematicActive = killCamActive || introActive || extractActive;
  useEffect(() => {
    if (cinematicActive) {
      joyPointerId.current = null;
      sprintLockArmedRef.current = false;
      sprintLockedRef.current = false;
      setJoyActive(false);
      setSprintLocked(false);
      setSprintLockZone('hidden');
      setKnobTransform(0, 0);
      onMove(0, 0);
      lookPointerId.current = null;
      firePointerId.current = null;
      rightFireHeldRef.current = false;
      setFireHeld(false);
      leftFirePointerId.current = null;
      leftFireHeldRef.current = false;
      setLeftFireHeld(false);
      onFire(false);
      if (shieldPointerId.current !== null) {
        shieldPointerId.current = null;
        setShieldPressed(false);
        setShieldCancelHover(false);
        onShieldCancel();
      }
    }
  }, [cinematicActive, onFire, onMove, onShieldCancel]);

  useEffect(() => {
    return () => {
      joyPointerId.current = null;
      sprintLockArmedRef.current = false;
      sprintLockedRef.current = false;
      lookPointerId.current = null;
      firePointerId.current = null;
      rightFireHeldRef.current = false;
      leftFirePointerId.current = null;
      leftFireHeldRef.current = false;
      shieldPointerId.current = null;
      onFire(false);
      onMove(0, 0);
      onShieldCancel();
    };
  }, [onFire, onMove, onShieldCancel]);

  if (cinematicActive) {
    return (
      <button
        type="button"
        data-touch-control="true"
        aria-label={
          extractActive
            ? 'Skip extraction cinematic'
            : introActive
              ? 'Skip insertion cutscene'
              : 'Skip takedown cinematic'
        }
        onPointerDown={(e) => {
          e.stopPropagation();
          if (extractActive) onSkipExtract?.();
          else if (introActive) onSkipIntro();
          else onSkipKillCam();
        }}
        className="fixed inset-0 z-20 bg-transparent pointer-events-auto"
        style={{ touchAction: 'none' }}
      />
    );
  }

  const { joystick, fire, leftFire, jump, dash, reload, swap, cover, crouch, shield, aim } = settings.buttons;

  const handleJoyDown = (e: PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    // Touching the joystick again cancels auto-sprint lock and gives instant manual control
    if (sprintLockedRef.current) {
      cancelSprintLock();
    }
    if (joyPointerId.current !== null && joyPointerId.current !== e.pointerId) {
      resetJoystick(true);
    }
    joyPointerId.current = e.pointerId;
    joyScaleRef.current = Math.max(0.5, joystick.scale);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback
    }
    const rect = e.currentTarget.getBoundingClientRect();
    joyOrigin.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    setJoyActive(true);
    updateJoy(e.clientX, e.clientY);
  };

  const updateJoy = (clientX: number, clientY: number) => {
    const scale = joyScaleRef.current;
    const d = mapScreenDeltaToStage(
      clientX - joyOrigin.current.x,
      clientY - joyOrigin.current.y,
      landscapeRotated
    );
    const rawX = d.dx / scale;
    const rawY = d.dy / scale;
    const dist = Math.hypot(rawX, rawY);
    const clampedDist = Math.min(dist, JOY_RADIUS);
    const angle = Math.atan2(rawY, rawX);
    const ox = dist > 0.001 ? Math.cos(angle) * clampedDist : 0;
    const oy = dist > 0.001 ? Math.sin(angle) * clampedDist : 0;
    setKnobTransform(ox, oy);

    // Slide-Lock Auto-Sprint track above joystick (straight-ish upward drag)
    const alignedUp = Math.abs(rawX) < JOY_RADIUS * 0.78;
    if (alignedUp && rawY < -JOY_RADIUS * 1.15) {
      if (!sprintLockArmedRef.current) {
        sprintLockArmedRef.current = true;
        setSprintLockZone('armed');
      }
    } else if (alignedUp && rawY < -JOY_RADIUS * 0.65) {
      sprintLockArmedRef.current = false;
      setSprintLockZone((prev) => (prev === 'ready' ? prev : 'ready'));
    } else {
      sprintLockArmedRef.current = false;
      setSprintLockZone((prev) => (prev === 'hidden' ? prev : 'hidden'));
    }

    // Responsive full-speed ramp so small thumb travel hits crisp strafing/sprinting immediately
    const normMag = Math.min(1, dist / (JOY_RADIUS * 0.78));
    onMove(dist > 0.001 ? Math.cos(angle) * normMag : 0, dist > 0.001 ? -Math.sin(angle) * normMag : 0);
  };

  const handleJoyMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== joyPointerId.current) return;
    e.stopPropagation();
    updateJoy(e.clientX, e.clientY);
  };

  const handleJoyEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== joyPointerId.current) return;
    e.stopPropagation();
    finalizeJoystickRelease();
  };

  const handleLookDown = (e: PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    // Ignore secondary touches while already dragging the camera to stop ghost-touch spins
    if (lookPointerId.current !== null && lookPointerId.current !== e.pointerId) {
      return;
    }
    lookPointerId.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback
    }
    lookLast.current = { x: e.clientX, y: e.clientY };
  };

  const handleLookMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointerId.current) return;
    e.stopPropagation();
    const d = mapScreenDeltaToStage(
      e.clientX - lookLast.current.x,
      e.clientY - lookLast.current.y,
      landscapeRotated
    );
    lookLast.current = { x: e.clientX, y: e.clientY };
    // Reject impossible single-frame coordinate jumps caused by OS palm/ghost touches
    if (Math.hypot(d.dx, d.dy) > 120) return;
    onLook(d.dx, d.dy);
  };

  const handleLookEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointerId.current) return;
    e.stopPropagation();
    resetLook();
  };

  const applyFireTransform = (tx: number, ty: number, scaleMult: number, animate: boolean) => {
    const s = fire.scale * scaleMult;
    const btn = fireBtnRef.current;
    if (btn) {
      btn.style.transition = animate
        ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), background-color 120ms ease-out, box-shadow 140ms ease-out'
        : 'background-color 100ms ease-out, box-shadow 120ms ease-out';
      btn.style.transform = `translate3d(calc(-50% + ${tx}px), calc(-50% + ${ty}px), 0) scale(${s})`;
    }
    const halo = fireHaloRef.current;
    if (halo) {
      halo.style.transition = animate
        ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease-out'
        : 'opacity 100ms ease-out';
      halo.style.transform = `translate3d(calc(-50% + ${tx * 0.5}px), calc(-50% + ${ty * 0.5}px), 0) scale(${
        fire.scale * (animate ? 1 : 1.16)
      })`;
      halo.style.opacity = animate ? '0.32' : '0.85';
    }
  };

  const handleFireDown = (e: PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (firePointerId.current !== null) return;
    firePointerId.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback
    }

    fireStart.current = { x: e.clientX, y: e.clientY };
    fireLast.current = { x: e.clientX, y: e.clientY };

    applyFireTransform(0, 0, 0.94, false);
    rightFireHeldRef.current = true;
    setFireHeld(true);
    emitCombinedFire();
  };

  const handleFireMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== firePointerId.current) return;
    e.stopPropagation();

    const d = mapScreenDeltaToStage(
      e.clientX - fireLast.current.x,
      e.clientY - fireLast.current.y,
      landscapeRotated
    );
    fireLast.current = { x: e.clientX, y: e.clientY };

    // Always move crosshair/camera crisply with fire button drag (scaled by fireAimSensitivity)
    const moveMag = Math.hypot(d.dx, d.dy);
    if (moveMag > 120) return;
    const accel = moveMag > 4 ? Math.min(1.85, 1 + (moveMag - 4) * 0.04) : 1;
    const fireGain = FIRE_AIM_GAIN * settings.fireAimSensitivity;
    onLook(d.dx * fireGain * accel, d.dy * fireGain * accel);

    if (settings.floatingFire) {
      const off = mapScreenDeltaToStage(
        e.clientX - fireStart.current.x,
        e.clientY - fireStart.current.y,
        landscapeRotated
      );
      const clampedX = Math.max(FIRE_FLOAT_MIN_X, Math.min(FIRE_FLOAT_MAX_X, off.dx));
      const clampedY = Math.max(FIRE_FLOAT_MIN_Y, Math.min(FIRE_FLOAT_MAX_Y, off.dy));
      applyFireTransform(clampedX, clampedY, 0.94, false);
    }
  };

  const handleFireEnd = (e: PointerEvent<HTMLButtonElement>) => {
    if (firePointerId.current === null || e.pointerId !== firePointerId.current) return;
    e.stopPropagation();
    resetFire();
  };

  const handleLeftFireDown = (e: PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (leftFirePointerId.current !== null) return;
    leftFirePointerId.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback
    }
    leftFireHeldRef.current = true;
    setLeftFireHeld(true);
    emitCombinedFire();
  };

  const handleLeftFireEnd = (e: PointerEvent<HTMLButtonElement>) => {
    if (leftFirePointerId.current === null || e.pointerId !== leftFirePointerId.current) return;
    e.stopPropagation();
    resetLeftFire();
  };

  return (
    <div
      className="fixed inset-0 z-15 pointer-events-none select-none"
      data-touch-controls-root="true"
      aria-label="Touch Controls"
    >
      {/* Full-playfield camera look drag surface (multi-touch aiming anywhere away from buttons) */}
      <div
        data-touch-control="true"
        onPointerDown={handleLookDown}
        onPointerMove={handleLookMove}
        onPointerUp={handleLookEnd}
        onPointerCancel={handleLookEnd}
        onLostPointerCapture={handleLookEnd}
        className="fixed top-20 right-0 bottom-0 left-[34%] pointer-events-auto"
        style={{ touchAction: 'none' }}
        aria-hidden="true"
      />

      {/* Custom-Positioned Analog Virtual Joystick */}
      <div
        data-touch-control="true"
        data-testid="touch-joystick"
        role="group"
        aria-label="Movement joystick"
        onPointerDown={handleJoyDown}
        onPointerMove={handleJoyMove}
        onPointerUp={handleJoyEnd}
        onPointerCancel={handleJoyEnd}
        onLostPointerCapture={handleJoyEnd}
        className="fixed pointer-events-auto flex items-center justify-center rounded-full"
        style={{
          left: `${joystick.x}%`,
          top: `${joystick.y}%`,
          width: '118px',
          height: '118px',
          opacity: joystick.opacity,
          transform: `translate(-50%, -50%) scale(${joystick.scale})`,
          backgroundColor: joyActive ? 'rgba(20, 22, 24, 0.58)' : 'rgba(20, 22, 24, 0.36)',
          border: `2px solid ${joyActive ? 'rgba(199, 167, 98, 0.88)' : 'rgba(240, 233, 220, 0.32)'}`,
          touchAction: 'none',
        }}
      >
        {/* Sprint-Lock Slide Track (appears above joystick while dragging straight forward) */}
        {sprintLockZone !== 'hidden' && (
          <div
            data-testid="sprint-lock-track"
            aria-hidden="true"
            className="absolute left-1/2 -translate-x-1/2 pointer-events-none flex flex-col items-center"
            style={{ top: '-88px' }}
          >
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center transition-all duration-120"
              style={{
                backgroundColor:
                  sprintLockZone === 'armed' ? 'rgba(240, 200, 110, 0.92)' : 'rgba(18, 22, 26, 0.72)',
                border: `2px solid ${sprintLockZone === 'armed' ? '#fff4d4' : 'rgba(240, 200, 110, 0.6)'}`,
                color: sprintLockZone === 'armed' ? '#141311' : '#f0c86e',
                boxShadow:
                  sprintLockZone === 'armed'
                    ? '0 0 0 6px rgba(240, 200, 110, 0.28), 0 6px 18px rgba(0, 0, 0, 0.5)'
                    : '0 4px 12px rgba(0, 0, 0, 0.4)',
                transform: `scale(${sprintLockZone === 'armed' ? 1.16 : 0.96})`,
              }}
            >
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                <rect x="6" y="11" width="12" height="9" rx="2" />
                <path d="M8 11V8a4 4 0 0 1 8 0v3" />
              </svg>
            </div>
            <div
              className="w-[2px] h-10"
              style={{
                background:
                  sprintLockZone === 'armed'
                    ? 'linear-gradient(to bottom, #f0c86e, rgba(240, 200, 110, 0.15))'
                    : 'linear-gradient(to bottom, rgba(240, 233, 220, 0.55), transparent)',
              }}
            />
          </div>
        )}

        {/* Active Sprint-Lock Cancel Badge */}
        {sprintLocked && !joyActive && (
          <button
            type="button"
            data-touch-control="true"
            data-testid="sprint-lock-badge"
            aria-label="Cancel auto sprint"
            onPointerDown={(e) => {
              e.stopPropagation();
              cancelSprintLock();
              onMove(0, 0);
            }}
            className="absolute left-1/2 -translate-x-1/2 -top-11 px-2.5 py-1 rounded-full pointer-events-auto flex items-center gap-1 whitespace-nowrap font-display text-[10px] font-bold uppercase tracking-[0.12em] cursor-pointer"
            style={{
              backgroundColor: 'rgba(240, 200, 110, 0.95)',
              color: '#141311',
              border: '1.5px solid #fff3d1',
              boxShadow: '0 4px 14px rgba(0, 0, 0, 0.52)',
              touchAction: 'none',
            }}
          >
            <svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="6 14 12 8 18 14" />
              <polyline points="6 19 12 13 18 19" />
            </svg>
            <span>Sprint Lock</span>
          </button>
        )}

        <div className="absolute inset-0 pointer-events-none opacity-35">
          <div className="absolute left-1/2 top-2 -translate-x-1/2 w-[2px] h-2 bg-[#f0e9dc]" />
          <div className="absolute left-1/2 bottom-2 -translate-x-1/2 w-[2px] h-2 bg-[#f0e9dc]" />
          <div className="absolute top-1/2 left-2 -translate-y-1/2 h-[2px] w-2 bg-[#f0e9dc]" />
          <div className="absolute top-1/2 right-2 -translate-y-1/2 h-[2px] w-2 bg-[#f0e9dc]" />
        </div>

        <div
          ref={joyKnobRef}
          data-testid="touch-joystick-knob"
          className="rounded-full pointer-events-none"
          style={{
            width: '46px',
            height: '46px',
            backgroundColor: joyActive || sprintLocked ? '#c7a762' : 'rgba(240, 233, 220, 0.82)',
            border: '2px solid rgba(18, 20, 22, 0.82)',
            boxShadow: sprintLocked
              ? '0 0 0 4px rgba(240, 200, 110, 0.35), 0 4px 12px rgba(0, 0, 0, 0.45)'
              : '0 4px 12px rgba(0, 0, 0, 0.45)',
            transform: 'translate3d(0px, 0px, 0px)',
            willChange: 'transform',
          }}
        />
      </div>

      {/* Floating Aim-and-Fire Guide Halo */}
      {settings.floatingFire && (
        <div
          ref={fireHaloRef}
          aria-hidden="true"
          className="fixed rounded-full pointer-events-none"
          style={{
            left: `${fire.x}%`,
            top: `${fire.y}%`,
            width: '92px',
            height: '92px',
            transform: `translate3d(-50%, -50%, 0) scale(${fire.scale})`,
            border: '1.5px dashed rgba(240, 233, 220, 0.45)',
            opacity: 0.32 * fire.opacity,
          }}
        />
      )}

      {/* Custom-Positioned Floating Aim-and-Fire Button */}
      <button
        ref={fireBtnRef}
        type="button"
        data-touch-control="true"
        data-testid="floating-fire-btn"
        aria-label="Fire and aim"
        onPointerDown={handleFireDown}
        onPointerMove={handleFireMove}
        onPointerUp={handleFireEnd}
        onPointerCancel={handleFireEnd}
        onLostPointerCapture={handleFireEnd}
        className="fixed w-[78px] h-[78px] rounded-full pointer-events-auto flex items-center justify-center cursor-pointer"
        style={{
          left: `${fire.x}%`,
          top: `${fire.y}%`,
          opacity: fire.opacity,
          transform: `translate3d(-50%, -50%, 0) scale(${fire.scale})`,
          backgroundColor: fireHeld ? 'rgba(224, 72, 59, 0.96)' : 'rgba(196, 58, 46, 0.88)',
          border: `3px solid ${fireHeld ? '#f5d27a' : '#f0e9dc'}`,
          boxShadow: fireHeld
            ? '0 0 0 6px rgba(224, 72, 59, 0.28), 0 8px 24px rgba(0, 0, 0, 0.58)'
            : '0 6px 20px rgba(0, 0, 0, 0.5)',
          color: '#f8f4ea',
          touchAction: 'none',
          willChange: 'transform',
        }}
      >
        <svg viewBox="0 0 24 24" className="w-8 h-8 pointer-events-none" fill="none" stroke="currentColor" strokeWidth="2.1">
          <circle cx="12" cy="12" r="4" fill="currentColor" />
          <path d="M12 1.5v4.2M12 18.3v4.2M1.5 12h4.2M18.3 12h4.2" strokeLinecap="round" />
        </svg>
      </button>

      {/* Fixed Secondary Left Fire Button (Free Fire-style above joystick) */}
      <button
        type="button"
        data-touch-control="true"
        data-testid="left-fire-btn"
        aria-label="Left fire button"
        aria-pressed={leftFireHeld}
        onPointerDown={handleLeftFireDown}
        onPointerUp={handleLeftFireEnd}
        onPointerCancel={handleLeftFireEnd}
        onLostPointerCapture={handleLeftFireEnd}
        className="fixed w-[58px] h-[58px] rounded-full pointer-events-auto flex items-center justify-center cursor-pointer transition-transform duration-75"
        style={{
          left: `${leftFire.x}%`,
          top: `${leftFire.y}%`,
          opacity: leftFire.opacity,
          transform: `translate(-50%, -50%) scale(${leftFire.scale * (leftFireHeld ? 0.91 : 1)})`,
          backgroundColor: leftFireHeld ? 'rgba(224, 72, 59, 0.96)' : 'rgba(196, 58, 46, 0.85)',
          border: `2.5px solid ${leftFireHeld ? '#f5d27a' : '#f0e9dc'}`,
          boxShadow: leftFireHeld
            ? '0 0 0 5px rgba(224, 72, 59, 0.3), 0 6px 18px rgba(0, 0, 0, 0.56)'
            : '0 4px 16px rgba(0, 0, 0, 0.48)',
          color: '#f8f4ea',
          touchAction: 'none',
        }}
      >
        <svg viewBox="0 0 24 24" className="w-6 h-6 pointer-events-none" fill="none" stroke="currentColor" strokeWidth="2.1">
          <circle cx="12" cy="12" r="4" fill="currentColor" />
          <path d="M12 2.2v3.6M12 18.2v3.6M2.2 12h3.6M18.2 12h3.6" strokeLinecap="round" />
        </svg>
      </button>

      {/* Jump */}
      <button
        type="button"
        data-touch-control="true"
        aria-label="Jump"
        onPointerDown={(e) => {
          e.stopPropagation();
          onJump();
        }}
        className="fixed w-[46px] h-[46px] rounded-full pointer-events-auto flex items-center justify-center text-[#f0e9dc] active:brightness-125"
        style={{
          left: `${jump.x}%`,
          top: `${jump.y}%`,
          opacity: jump.opacity,
          transform: `translate(-50%, -50%) scale(${jump.scale})`,
          backgroundColor: 'rgba(18, 20, 22, 0.78)',
          border: '1.5px solid rgba(240, 233, 220, 0.36)',
          touchAction: 'none',
        }}
      >
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.2">
          <polyline points="6 15 12 9 18 15" />
        </svg>
      </button>

      {/* Forward Slide-Dash Button with Circular Cooldown Ring */}
      <button
        type="button"
        data-touch-control="true"
        data-testid="dash-btn"
        aria-label="Forward slide dash"
        aria-pressed={dashing}
        onPointerDown={(e) => {
          e.stopPropagation();
          setDashPressed(true);
          onDash();
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          setDashPressed(false);
        }}
        onPointerCancel={() => setDashPressed(false)}
        onPointerLeave={() => setDashPressed(false)}
        className="fixed w-[50px] h-[50px] rounded-full pointer-events-auto flex items-center justify-center transition-transform duration-75"
        style={{
          left: `${dash.x}%`,
          top: `${dash.y}%`,
          opacity: dashCooldownRatio > 0 && !dashing ? dash.opacity * 0.65 : dash.opacity,
          transform: `translate(-50%, -50%) scale(${dash.scale * (dashPressed || dashing ? 0.91 : 1)})`,
          backgroundColor: dashing
            ? 'rgba(240, 200, 110, 0.94)'
            : dashCooldownRatio > 0
              ? 'rgba(18, 20, 22, 0.66)'
              : 'rgba(18, 20, 22, 0.84)',
          border: `2px solid ${
            dashing
              ? '#fff4d4'
              : dashCooldownRatio > 0
                ? 'rgba(240, 233, 220, 0.24)'
                : 'rgba(240, 200, 110, 0.86)'
          }`,
          boxShadow: dashing
            ? '0 0 0 6px rgba(240, 200, 110, 0.34), 0 6px 18px rgba(0, 0, 0, 0.52)'
            : '0 4px 14px rgba(0, 0, 0, 0.46)',
          color: dashing ? '#141311' : dashCooldownRatio > 0 ? '#a9a296' : '#f7dc96',
          touchAction: 'none',
        }}
      >
        {dashCooldownRatio > 0 && !dashing && (
          <svg
            viewBox="0 0 50 50"
            className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
            aria-hidden="true"
          >
            <circle
              cx="25"
              cy="25"
              r="22"
              fill="none"
              stroke="#f0c86e"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={138.2}
              strokeDashoffset={138.2 * (1 - Math.max(0, Math.min(1, dashCooldownRatio)))}
            />
          </svg>
        )}
        <svg
          viewBox="0 0 24 24"
          className="w-5 h-5 pointer-events-none"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M4 17l5-5-5-5" />
          <path d="M12 17l5-5-5-5" />
          <line x1="19" y1="19" x2="22" y2="19" />
        </svg>
      </button>

      {/* Reload */}
      <button
        type="button"
        data-touch-control="true"
        aria-label="Reload weapon"
        onPointerDown={(e) => {
          e.stopPropagation();
          onReload();
        }}
        className="fixed w-[46px] h-[46px] rounded-full pointer-events-auto flex items-center justify-center text-[#f0e9dc] active:brightness-125"
        style={{
          left: `${reload.x}%`,
          top: `${reload.y}%`,
          opacity: reload.opacity,
          transform: `translate(-50%, -50%) scale(${reload.scale})`,
          backgroundColor: 'rgba(18, 20, 22, 0.78)',
          border: '1.5px solid rgba(240, 233, 220, 0.36)',
          touchAction: 'none',
        }}
      >
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M21 12a9 9 0 1 1-2.64-6.36" />
          <polyline points="21 3 21 9 15 9" />
        </svg>
      </button>

      {/* Swap Weapon */}
      <button
        type="button"
        data-touch-control="true"
        aria-label="Switch weapon"
        onPointerDown={(e) => {
          e.stopPropagation();
          onSwitchWeapon();
        }}
        className="fixed min-w-[50px] h-[46px] px-2.5 rounded-full pointer-events-auto flex items-center justify-center font-display text-sm font-bold tracking-wide text-[#f0e9dc] active:brightness-125"
        style={{
          left: `${swap.x}%`,
          top: `${swap.y}%`,
          opacity: swap.opacity,
          transform: `translate(-50%, -50%) scale(${swap.scale})`,
          backgroundColor: 'rgba(18, 20, 22, 0.78)',
          border: '1.5px solid rgba(199, 167, 98, 0.74)',
          touchAction: 'none',
        }}
      >
        {WEAPONS[weaponId === primaryWeaponId ? secondaryWeaponId : primaryWeaponId].shortLabel}
      </button>

      {canRevivePartner && onRevive && (
        <button
          type="button"
          data-touch-control="true"
          data-testid="revive-btn"
          aria-label="Hold to revive teammate"
          onPointerDown={(e) => { e.stopPropagation(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch {} onRevive(true); }}
          onPointerUp={(e) => { e.stopPropagation(); onRevive(false); }}
          onPointerCancel={(e) => { e.stopPropagation(); onRevive(false); }}
          onLostPointerCapture={() => onRevive(false)}
          className="fixed left-1/2 -translate-x-1/2 bottom-[29%] min-w-[146px] h-[48px] px-4 rounded-full pointer-events-auto flex items-center justify-center font-display text-sm font-bold uppercase tracking-[0.1em]"
          style={{ backgroundColor: revivingPartner ? 'rgba(56, 189, 248, 0.96)' : 'rgba(10, 38, 54, 0.94)', border: '2px solid #7dd3fc', color: revivingPartner ? '#08131a' : '#e0f2fe', boxShadow: '0 6px 20px rgba(0, 0, 0, 0.55)', touchAction: 'none' }}
        >
          <span>{revivingPartner ? `Reviving ${Math.round(reviveProgress * 100)}%` : 'Hold to Revive'}</span>
        </button>
      )}

      {/* Contextual Enemy Rifle Pickup / Throwable One-Shot Toss Button */}
      {(nearPickupPrompt || hasThrowableGun) && (
        <button
          type="button"
          data-touch-control="true"
          data-testid={hasThrowableGun ? 'throw-gun-btn' : 'grab-gun-btn'}
          aria-label={hasThrowableGun ? 'Hold to aim and release to throw rifle' : 'Grab dropped rifle'}
          onPointerDown={(e) => {
            e.stopPropagation();
            if (hasThrowableGun) {
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Safe fallback
              }
              onThrowAim(true);
            } else {
              onPickupGun();
            }
          }}
          onPointerUp={(e) => {
            if (!hasThrowableGun) return;
            e.stopPropagation();
            onThrowAim(false);
          }}
          onPointerCancel={(e) => {
            if (!hasThrowableGun) return;
            e.stopPropagation();
            onThrowAim(false);
          }}
          className="fixed left-1/2 -translate-x-1/2 bottom-[20%] min-w-[118px] h-[48px] px-4 rounded-full pointer-events-auto flex items-center justify-center gap-2 font-display text-base font-bold uppercase tracking-[0.08em] active:scale-95 transition-transform"
          style={{
            backgroundColor: aimingThrow
              ? 'rgba(224, 72, 59, 0.94)'
              : hasThrowableGun
                ? 'rgba(218, 152, 42, 0.94)'
                : 'rgba(26, 22, 16, 0.9)',
            border: '2px solid #ffd87a',
            color: hasThrowableGun ? '#141311' : '#ffd87a',
            boxShadow: '0 6px 20px rgba(0, 0, 0, 0.55)',
            touchAction: 'none',
          }}
        >
          <span>{hasThrowableGun ? (aimingThrow ? 'Release' : 'Throw') : 'Grab Gun'}</span>
        </button>
      )}

      {/* Permanent Crouch Toggle */}
      <button
        type="button"
        data-touch-control="true"
        data-testid="crouch-btn"
        aria-pressed={crouching}
        aria-label={crouching ? 'Stand up' : 'Crouch'}
        onPointerDown={(e) => {
          e.stopPropagation();
          onCrouch();
        }}
        className="fixed w-[48px] h-[48px] rounded-full pointer-events-auto flex items-center justify-center active:brightness-125"
        style={{
          left: `${crouch.x}%`,
          top: `${crouch.y}%`,
          opacity: crouch.opacity,
          transform: `translate(-50%, -50%) scale(${crouch.scale})`,
          backgroundColor: crouching ? 'rgba(199, 167, 98, 0.92)' : 'rgba(18, 20, 22, 0.78)',
          border: `2px solid ${crouching ? '#c7a762' : 'rgba(240, 233, 220, 0.38)'}`,
          color: crouching ? '#141311' : '#f0e9dc',
          touchAction: 'none',
        }}
      >
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="13" cy="6" r="2.2" />
          <path d="M9.5 11.5l3.5-1.5 2.8 3.2-2.8 2.3" />
          <path d="M9.5 11.5l-2 4.5 3.5 3" />
          <path d="M13 15.5l4.2 3.5" />
        </svg>
      </button>

      {/* Cover */}
      <button
        type="button"
        data-touch-control="true"
        aria-label={inCover ? 'Leave cover' : 'Take cover'}
        onPointerDown={(e) => {
          e.stopPropagation();
          onCover();
        }}
        className="fixed w-[48px] h-[48px] rounded-full pointer-events-auto flex flex-col items-center justify-center active:brightness-125"
        style={{
          left: `${cover.x}%`,
          top: `${cover.y}%`,
          opacity: cover.opacity,
          transform: `translate(-50%, -50%) scale(${cover.scale})`,
          backgroundColor: inCover
            ? 'rgba(199, 167, 98, 0.92)'
            : nearCoverPrompt
              ? 'rgba(199, 167, 98, 0.34)'
              : 'rgba(18, 20, 22, 0.78)',
          border: `2px solid ${inCover || nearCoverPrompt ? '#c7a762' : 'rgba(240, 233, 220, 0.38)'}`,
          color: inCover ? '#141311' : '#f0e9dc',
          touchAction: 'none',
        }}
      >
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.1">
          <path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z" />
        </svg>
      </button>

      {/* Cancel Wall Placement Target (appears while holding Wall button to aim) */}
      {(shieldPressed || aimingShield) && (
        <div
          ref={shieldCancelBtnRef}
          data-touch-control="true"
          data-testid="shield-cancel-btn"
          aria-label="Release here to cancel wall placement"
          className="fixed w-[48px] h-[48px] rounded-full pointer-events-none flex items-center justify-center transition-transform duration-100"
          style={{
            left: `${shield.x}%`,
            top: `${Math.max(12, shield.y - 16)}%`,
            transform: `translate(-50%, -50%) scale(${shieldCancelHover ? 1.18 : 1})`,
            backgroundColor: shieldCancelHover ? 'rgba(218, 56, 46, 0.96)' : 'rgba(24, 24, 24, 0.88)',
            border: `2px solid ${shieldCancelHover ? '#ffcdc7' : 'rgba(240, 120, 110, 0.8)'}`,
            color: '#fff2ef',
            boxShadow: shieldCancelHover
              ? '0 0 0 6px rgba(224, 72, 59, 0.34), 0 6px 20px rgba(0,0,0,0.5)'
              : '0 4px 16px rgba(0,0,0,0.45)',
          }}
        >
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
            <line x1="6" y1="6" x2="18" y2="18" />
            <line x1="18" y1="6" x2="6" y2="18" />
          </svg>
        </div>
      )}

      {/* Portable Tactical Shield Wall ("Gloo Wall") — hold & drag to aim, release to place */}
      <button
        type="button"
        data-touch-control="true"
        data-testid="shield-btn"
        data-pressed={shieldPressed || aimingShield ? 'true' : 'false'}
        aria-label={`Hold to aim portable cover (${shieldsRemaining} remaining)`}
        aria-pressed={shieldPressed || aimingShield}
        disabled={shieldsRemaining <= 0}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (shieldsRemaining <= 0 || shieldPointerId.current !== null) return;
          shieldPointerId.current = e.pointerId;
          shieldLast.current = { x: e.clientX, y: e.clientY };
          setShieldPressed(true);
          setShieldCancelHover(false);
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Safe fallback if browser declines capture
          }
          onShieldAim(true);
        }}
        onPointerMove={(e) => {
          if (shieldPointerId.current !== e.pointerId) return;
          e.stopPropagation();
          const d = mapScreenDeltaToStage(
            e.clientX - shieldLast.current.x,
            e.clientY - shieldLast.current.y,
            landscapeRotated
          );
          shieldLast.current = { x: e.clientX, y: e.clientY };
          const hoveringCancel = isOverShieldCancel(e.clientX, e.clientY);
          setShieldCancelHover(hoveringCancel);
          if (!hoveringCancel && Math.hypot(d.dx, d.dy) <= 120) {
            const aimGain = FIRE_AIM_GAIN * settings.aimSensitivity * 0.92;
            onLook(d.dx * aimGain, d.dy * aimGain);
          }
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          if (shieldPointerId.current !== e.pointerId) return;
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            // Already released
          }
          shieldPointerId.current = null;
          setShieldPressed(false);
          const cancel = isOverShieldCancel(e.clientX, e.clientY);
          setShieldCancelHover(false);
          if (cancel) {
            onShieldCancel();
          } else {
            onShieldAim(false);
          }
        }}
        onPointerCancel={(e) => {
          e.stopPropagation();
          if (shieldPointerId.current !== e.pointerId) return;
          shieldPointerId.current = null;
          setShieldPressed(false);
          setShieldCancelHover(false);
          onShieldCancel();
        }}
        onLostPointerCapture={() => {
          if (shieldPointerId.current !== null) {
            shieldPointerId.current = null;
            setShieldPressed(false);
            setShieldCancelHover(false);
            onShieldCancel();
          }
        }}
        className="fixed w-[48px] h-[48px] rounded-full pointer-events-auto flex items-center justify-center transition-transform duration-75"
        style={{
          left: `${shield.x}%`,
          top: `${shield.y}%`,
          opacity: shieldsRemaining > 0 ? shield.opacity : shield.opacity * 0.45,
          transform: `translate(-50%, -50%) scale(${shield.scale * (shieldPressed || aimingShield ? 0.92 : 1)})`,
          backgroundColor:
            shieldsRemaining > 0
              ? shieldPressed || aimingShield
                ? 'rgba(56, 198, 232, 0.94)'
                : 'rgba(18, 42, 54, 0.88)'
              : 'rgba(18, 20, 22, 0.68)',
          border: `2px solid ${
            shieldsRemaining > 0
              ? shieldPressed || aimingShield
                ? '#e0fbff'
                : '#5ce1ff'
              : 'rgba(240, 233, 220, 0.25)'
          }`,
          boxShadow:
            (shieldPressed || aimingShield) && shieldsRemaining > 0
              ? '0 0 0 6px rgba(92, 225, 255, 0.34), 0 6px 18px rgba(0, 0, 0, 0.5)'
              : undefined,
          color: shieldsRemaining > 0 ? (shieldPressed || aimingShield ? '#09161d' : '#aaf2ff') : '#969086',
          touchAction: 'none',
        }}
      >
        <svg viewBox="0 0 24 24" className="w-5 h-5 pointer-events-none" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinejoin="round">
          <path d="M4 9c5-2.6 11-2.6 16 0v9c-5-1.8-11-1.8-16 0V9z" />
          <line x1="9.3" y1="7.8" x2="9.3" y2="17" />
          <line x1="14.7" y1="7.8" x2="14.7" y2="17" />
        </svg>
        <span
          data-testid="shield-count"
          className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full flex items-center justify-center font-display text-[11px] font-bold leading-none tabular-nums"
          style={{
            backgroundColor: shieldsRemaining > 0 ? '#5ce1ff' : '#4a4742',
            color: '#0e1418',
            border: '1.5px solid #0e1418',
          }}
        >
          {shieldsRemaining}
        </span>
      </button>

      {/* Aim (ADS) */}
      <button
        type="button"
        data-touch-control="true"
        aria-label={aiming ? 'Exit aim down sights' : 'Aim down sights'}
        onPointerDown={(e) => {
          e.stopPropagation();
          onToggleAim();
        }}
        className="fixed w-[48px] h-[48px] rounded-full pointer-events-auto flex items-center justify-center active:brightness-125"
        style={{
          left: `${aim.x}%`,
          top: `${aim.y}%`,
          opacity: aim.opacity,
          transform: `translate(-50%, -50%) scale(${aim.scale})`,
          backgroundColor: aiming ? 'rgba(199, 167, 98, 0.92)' : 'rgba(18, 20, 22, 0.78)',
          border: `2px solid ${aiming ? '#c7a762' : 'rgba(240, 233, 220, 0.38)'}`,
          color: aiming ? '#141311' : '#f0e9dc',
          touchAction: 'none',
        }}
      >
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="7" />
          <line x1="12" y1="2" x2="12" y2="6" />
          <line x1="12" y1="18" x2="12" y2="22" />
          <line x1="2" y1="12" x2="6" y2="12" />
          <line x1="18" y1="12" x2="22" y2="12" />
        </svg>
      </button>
    </div>
  );
});
