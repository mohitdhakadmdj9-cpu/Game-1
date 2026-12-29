import { useCallback, useEffect, useRef, useState } from 'react';
import { BastionEngine } from './game/engine';
import { CoopClient, CoopConnectionStatus } from './game/coopClient';
import { CoopHudState, CoopRoomSnapshot, CoopSessionInfo, normalizeRoomCode } from './game/coopTypes';
import { ControlSettings, loadControlSettings, saveControlSettings } from './game/controlSettings';
import { DEFAULT_LOADOUT, PLAYER_MAX_HP, WEAPONS } from './game/mapData';
import { isPortraitViewport } from './game/rules';
import { HudSnapshot, LoadoutSelection, RunSummary, WeaponId } from './game/types';
import { TitleScreen } from './components/TitleScreen';
import { HudOverlay } from './components/HudOverlay';
import { TouchControls } from './components/TouchControls';
import { ControlsSettingsModal } from './components/ControlsSettingsModal';
import { LoadoutModal } from './components/LoadoutModal';
import { CoopModal } from './components/CoopModal';
import { StatusModal } from './components/StatusModal';

const LOADOUT_KEY = 'bastion_zero_loadout_v1';
const VALID_WEAPONS = new Set<WeaponId>(['carbine', 'smg', 'dmr', 'sniper']);

function loadSavedLoadout(): LoadoutSelection {
  try {
    const raw = localStorage.getItem(LOADOUT_KEY);
    if (!raw) return DEFAULT_LOADOUT;
    const parsed = JSON.parse(raw) as Partial<LoadoutSelection>;
    const primary = parsed.primary && VALID_WEAPONS.has(parsed.primary) ? parsed.primary : DEFAULT_LOADOUT.primary;
    let secondary = parsed.secondary && VALID_WEAPONS.has(parsed.secondary) ? parsed.secondary : DEFAULT_LOADOUT.secondary;
    if (secondary === primary) {
      secondary = primary === 'sniper' ? 'smg' : 'sniper';
    }
    return { primary, secondary };
  } catch {
    return DEFAULT_LOADOUT;
  }
}

function saveLoadout(loadout: LoadoutSelection): void {
  try {
    localStorage.setItem(LOADOUT_KEY, JSON.stringify(loadout));
  } catch {
    // ignore storage restrictions
  }
}

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  hp: PLAYER_MAX_HP,
  maxHp: PLAYER_MAX_HP,
  ghostHp: PLAYER_MAX_HP,
  weaponId: 'carbine',
  weaponName: 'M4-T Carbine',
  primaryWeaponId: DEFAULT_LOADOUT.primary,
  secondaryWeaponId: DEFAULT_LOADOUT.secondary,
  ammoInMag: 30,
  magSize: 30,
  reserveAmmo: 150,
  reloading: false,
  reloadProgress: 0,
  shieldsRemaining: 3,
  shieldsMax: 3,
  aimingShield: false,
  inCover: false,
  coverKind: null,
  peeking: false,
  crouching: false,
  stealthStatus: 'hidden',
  nearCoverPrompt: false,
  aiming: false,
  sprinting: false,
  dashing: false,
  dashCooldownRatio: 0,
  enemiesRemaining: 10,
  enemiesTotal: 10,
  kills: 0,
  headshots: 0,
  damageTaken: 0,
  elapsedSeconds: 0,
  score: 0,
  bestScore: 0,
  killCamActive: false,
  killCamLabel: '',
  killCamDetail: '',
  introActive: false,
  extractActive: false,
  hitMarkerKind: 'none',
  muted: false,
  pointerLocked: false,
  sectorLabel: 'Breach Road',
  hasThrowableGun: false,
  nearPickupPrompt: false,
  aimingThrow: false,
  throwLockedEnemy: false,
};

function detectTouchOrNarrow(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const touchPts = (navigator.maxTouchPoints || 0) > 0;
  return coarse || touchPts || Math.min(window.innerWidth, window.innerHeight) <= 600 || window.innerWidth <= 900;
}

function detectPortrait(): boolean {
  if (typeof window === 'undefined') return false;
  return isPortraitViewport(window.innerWidth, window.innerHeight);
}

async function requestLandscapeMode(): Promise<void> {
  try {
    const docEl = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    };
    if (!document.fullscreenElement) {
      if (docEl.requestFullscreen) {
        await docEl.requestFullscreen().catch(() => {});
      } else if (docEl.webkitRequestFullscreen) {
        await docEl.webkitRequestFullscreen().catch(() => {});
      }
    }
    const orient = screen.orientation as ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
    };
    if (orient?.lock) {
      await orient.lock('landscape').catch(() => {});
    }
  } catch {
    // Graceful no-op when fullscreen/orientation lock isn't permitted by the browser/iframe
  }
}

const INITIAL_COOP_HUD: CoopHudState = {
  active: false, roomCode: '', slot: 1, isHost: false,
  myDowned: false, myReviveProgress: 0, revivingPartner: false, revivingProgress: 0, partner: null,
};

function readInviteCodeFromUrl(): string {
  if (typeof window === 'undefined') return '';
  return normalizeRoomCode(new URLSearchParams(window.location.search).get('coop')) ?? '';
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<BastionEngine | null>(null);
  const coopClientRef = useRef<CoopClient | null>(null);
  const coopSessionRef = useRef<CoopSessionInfo | null>(null);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const crosshairRef = useRef<HTMLDivElement | null>(null);
  const damageVignetteRef = useRef<HTMLDivElement | null>(null);
  const hitArcLayerRef = useRef<HTMLDivElement | null>(null);
  const enemyBarsLayerRef = useRef<HTMLDivElement | null>(null);
  const extractFlashRef = useRef<HTMLDivElement | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [coopHud, setCoopHud] = useState<CoopHudState>(INITIAL_COOP_HUD);
  const [coopStatus, setCoopStatus] = useState<CoopConnectionStatus>('disconnected');
  const [coopRoom, setCoopRoom] = useState<CoopRoomSnapshot | null>(null);
  const [coopSession, setCoopSession] = useState<CoopSessionInfo | null>(null);
  const [coopError, setCoopError] = useState<string | null>(null);
  const [initialInviteCode] = useState<string>(() => readInviteCodeFromUrl());
  const [coopOpen, setCoopOpen] = useState<boolean>(() => Boolean(readInviteCodeFromUrl()));
  const [runSummary, setRunSummary] = useState<RunSummary | null>(null);
  const [showTouchControls, setShowTouchControls] = useState<boolean>(() => detectTouchOrNarrow());
  const [isPortrait, setIsPortrait] = useState<boolean>(() => detectPortrait());
  const [controlSettings, setControlSettings] = useState<ControlSettings>(() => loadControlSettings());
  const [loadout, setLoadout] = useState<LoadoutSelection>(() => loadSavedLoadout());
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [loadoutOpen, setLoadoutOpen] = useState<boolean>(false);
  const [loadoutSavedToast, setLoadoutSavedToast] = useState<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);
  const resumeAfterSettingsRef = useRef<boolean>(false);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let lastNarrow = window.innerWidth <= 900 || Math.min(window.innerWidth, window.innerHeight) <= 600;
    const onResize = () => {
      const portraitNow = detectPortrait();
      setIsPortrait(portraitNow);
      engineRef.current?.setLandscapeRotated(portraitNow);
      const isNarrow = window.innerWidth <= 900 || Math.min(window.innerWidth, window.innerHeight) <= 600;
      if (isNarrow !== lastNarrow) {
        lastNarrow = isNarrow;
        setShowTouchControls(detectTouchOrNarrow());
      }
    };
    onResize();
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const engine = new BastionEngine(container, {
      onHudUpdate: (snap) => setHud(snap),
      onEnemyBarsUpdate: () => {},
      onRunEnd: (summary) => setRunSummary(summary),
      onCoopHudUpdate: (snap) => setCoopHud(snap),
    });
    engineRef.current = engine;
    engine.setDomHooks({
      minimapCanvas: minimapRef.current,
      crosshairEl: crosshairRef.current,
      damageVignetteEl: damageVignetteRef.current,
      hitArcLayerEl: hitArcLayerRef.current,
      enemyBarsLayerEl: enemyBarsLayerRef.current,
      extractFlashEl: extractFlashRef.current,
    });
    engine.setSensitivitySettings({
      look: controlSettings.aimSensitivity,
      ads: controlSettings.adsSensitivity,
      fireAim: controlSettings.fireAimSensitivity,
    });
    engine.setAudioVolumes({
      sfxVolume: controlSettings.sfxVolume,
      winSoundVolume: controlSettings.winSoundVolume,
    });
    engine.setLoadout(loadout);
    engine.setLandscapeRotated(detectPortrait());

    const coop = new CoopClient({
      onStatusChange: (status) => setCoopStatus(status),
      onMessage: (msg) => {
        const eng = engineRef.current;
        switch (msg.type) {
          case 'room:joined':
            coopSessionRef.current = msg.session; setCoopSession(msg.session); setCoopRoom(msg.room); setCoopError(null); break;
          case 'room:state':
            setCoopRoom(msg.room); eng?.applyCoopRoomState(msg.room); break;
          case 'room:started': {
            const sess = coopSessionRef.current;
            setCoopRoom(msg.room); setCoopError(null); setCoopOpen(false); setLoadoutOpen(false); setSettingsOpen(false); setRunSummary(null);
            if (detectTouchOrNarrow()) void requestLandscapeMode();
            if (sess && eng) eng.startCoopMatch(msg.room, sess.playerId, sess.slot, msg.room.hostId === sess.playerId);
            break;
          }
          case 'room:ended': eng?.applyCoopRunEnded(msg.victory, msg.elapsedSeconds, msg.players); break;
          case 'room:error': setCoopError(msg.message); break;
          case 'room:left':
            coopSessionRef.current = null; setCoopSession(null); setCoopRoom(null); setCoopError(null); eng?.leaveCoopMatch(); break;
          case 'partner:state': eng?.applyCoopPartnerState(msg.player); break;
          case 'partner:shot': eng?.applyCoopPartnerShot(msg.mx, msg.my, msg.mz, msg.tx, msg.ty, msg.tz, msg.weaponId); break;
          case 'player:hp': eng?.applyCoopPlayerHp(msg.playerId, msg.hp, msg.downed, msg.reviveProgress); break;
          case 'player:revived': eng?.applyCoopPlayerRevived(msg.playerId, msg.hp); break;
          case 'enemy:hit': eng?.applyCoopEnemyHit(msg.enemyId, msg.hp, msg.isHeadshot, { x: msg.impactX, y: msg.impactY, z: msg.impactZ }, msg.attackerId); break;
          case 'enemy:killed': eng?.applyCoopEnemyKilled(msg); break;
          case 'enemy:sync': eng?.applyCoopEnemySync(msg.enemies); break;
          case 'enemy:shot_fx': eng?.applyCoopEnemyShotFx(msg.enemyId, msg.tx, msg.ty, msg.tz); break;
          case 'barrel:exploded': eng?.applyCoopBarrelExploded(msg.barrelId); break;
          case 'shield:deployed': eng?.applyCoopShieldDeployed(msg.shield); break;
          case 'shield:damaged': eng?.applyCoopShieldDamaged(msg.shieldId, msg.hp, msg.broken); break;
          case 'pickup:spawned': eng?.applyCoopPickupSpawned(msg.pickup); break;
          case 'pickup:claimed': eng?.applyCoopPickupClaimed(msg.pickupId); break;
        }
      },
    });
    coopClientRef.current = coop;
    engine.setCoopTransport({
      sendState: (state) => coop.send({ type: 'player:state', ...state }),
      sendShot: (shot) => coop.send({ type: 'player:shot', ...shot }),
      sendPlayerDamage: (amount, targetPlayerId) => coop.send({ type: 'player:damage', amount, targetPlayerId }),
      sendReviveTick: (targetPlayerId, progress) => coop.send({ type: 'player:revive_tick', targetPlayerId, progress }),
      sendEnemyDamage: (payload) => coop.send({ type: 'enemy:damage', ...payload }),
      sendEnemySync: (enemies) => coop.send({ type: 'enemy:sync', enemies }),
      sendEnemyShotFx: (enemyId, tx, ty, tz) => coop.send({ type: 'enemy:shot_fx', enemyId, tx, ty, tz }),
      sendBarrelExplode: (barrelId) => coop.send({ type: 'barrel:explode', barrelId }),
      sendShieldDeploy: (place) => coop.send({ type: 'shield:deploy', ...place }),
      sendShieldDamage: (shieldId, damage) => coop.send({ type: 'shield:damage', shieldId, damage }),
      sendPickupSpawn: (x, y, z) => coop.send({ type: 'pickup:spawn', x, y, z }),
      sendPickupClaim: (pickupId) => coop.send({ type: 'pickup:claim', pickupId }),
    });
    if (initialInviteCode) coop.connect();

    const params = new URLSearchParams(window.location.search);
    if (params.get('previewExtract') === '1') {
      const atRaw = Number(params.get('extractAt'));
      engine.startExtractCutscene(Number.isFinite(atRaw) && atRaw > 0 ? atRaw : 0);
    }

    return () => {
      engine.setCoopTransport(null);
      coop.disconnect();
      coopClientRef.current = null;
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Keep engine informed when viewport rotates between physical portrait & landscape
  useEffect(() => {
    engineRef.current?.setLandscapeRotated(isPortrait);
  }, [isPortrait]);

  // Sync sensitivity & audio volume slider changes live into the engine
  useEffect(() => {
    engineRef.current?.setSensitivitySettings({
      look: controlSettings.aimSensitivity,
      ads: controlSettings.adsSensitivity,
      fireAim: controlSettings.fireAimSensitivity,
    });
    engineRef.current?.setAudioVolumes({
      sfxVolume: controlSettings.sfxVolume,
      winSoundVolume: controlSettings.winSoundVolume,
    });
  }, [
    controlSettings.aimSensitivity,
    controlSettings.adsSensitivity,
    controlSettings.fireAimSensitivity,
    controlSettings.sfxVolume,
    controlSettings.winSoundVolume,
  ]);

  // Sync loadout changes live into the engine
  useEffect(() => {
    engineRef.current?.setLoadout(loadout);
  }, [loadout]);

  // Re-attach dynamic DOM refs whenever HUD mounts/updates on phase transition
  useEffect(() => {
    engineRef.current?.setDomHooks({
      minimapCanvas: minimapRef.current,
      crosshairEl: crosshairRef.current,
      damageVignetteEl: damageVignetteRef.current,
      hitArcLayerEl: hitArcLayerRef.current,
      enemyBarsLayerEl: enemyBarsLayerRef.current,
      extractFlashEl: extractFlashRef.current,
    });
  }, [hud.phase, showTouchControls]);

  const handleDeploy = useCallback(() => {
    if (coopSessionRef.current) {
      coopClientRef.current?.send({ type: 'room:leave' });
      coopSessionRef.current = null; setCoopSession(null); setCoopRoom(null);
      engineRef.current?.leaveCoopMatch();
    }
    if (detectTouchOrNarrow()) void requestLandscapeMode();
    setRunSummary(null);
    engineRef.current?.startGame();
  }, []);

  const handleRestart = useCallback(() => {
    setRunSummary(null);
    if (coopHud.active && coopSessionRef.current) {
      coopClientRef.current?.send({ type: 'room:restart' });
      return;
    }
    engineRef.current?.restartGame();
  }, [coopHud.active]);

  const handlePause = useCallback(() => engineRef.current?.pauseGame(), []);
  const handleResume = useCallback(() => engineRef.current?.resumeGame(), []);
  const handleTitle = useCallback(() => {
    if (coopSessionRef.current) {
      coopClientRef.current?.send({ type: 'room:leave' });
      coopSessionRef.current = null; setCoopSession(null); setCoopRoom(null);
      engineRef.current?.leaveCoopMatch();
    }
    setRunSummary(null);
    engineRef.current?.returnToTitle();
  }, []);

  const handleOpenCoop = useCallback(() => { setCoopError(null); setCoopOpen(true); coopClientRef.current?.connect(); }, []);
  const handleCloseCoop = useCallback(() => { setCoopError(null); setCoopOpen(false); }, []);
  const handleCoopCreate = useCallback((name: string) => { setCoopError(null); coopClientRef.current?.connect(); coopClientRef.current?.send({ type: 'room:create', name }); }, []);
  const handleCoopJoin = useCallback((code: string, name: string) => { setCoopError(null); coopClientRef.current?.connect(); coopClientRef.current?.send({ type: 'room:join', code, name }); }, []);
  const handleCoopStart = useCallback(() => { setCoopError(null); coopClientRef.current?.send({ type: 'room:start' }); }, []);
  const handleCoopLeave = useCallback(() => {
    coopClientRef.current?.send({ type: 'room:leave' });
    coopSessionRef.current = null; setCoopSession(null); setCoopRoom(null); setCoopError(null);
    engineRef.current?.leaveCoopMatch(); setCoopOpen(false);
  }, []);
  const handleToggleMute = useCallback(() => engineRef.current?.toggleMute(), []);
  const handleToggleTouch = useCallback(() => setShowTouchControls((prev) => !prev), []);

  const handleOpenSettings = useCallback(() => {
    if (hud.phase === 'playing') {
      resumeAfterSettingsRef.current = true;
      engineRef.current?.pauseGame();
    } else {
      resumeAfterSettingsRef.current = false;
    }
    setSettingsOpen(true);
  }, [hud.phase]);

  const handleSaveSettings = useCallback((next: ControlSettings) => {
    setControlSettings(next);
    saveControlSettings(next);
    engineRef.current?.setSensitivitySettings({
      look: next.aimSensitivity,
      ads: next.adsSensitivity,
      fireAim: next.fireAimSensitivity,
    });
    engineRef.current?.setAudioVolumes({
      sfxVolume: next.sfxVolume,
      winSoundVolume: next.winSoundVolume,
    });
    setSettingsOpen(false);
    if (resumeAfterSettingsRef.current) {
      resumeAfterSettingsRef.current = false;
      engineRef.current?.resumeGame();
    }
  }, []);

  const handleCancelSettings = useCallback(() => {
    engineRef.current?.stopPreviewWinSound();
    engineRef.current?.setAudioVolumes({
      sfxVolume: controlSettings.sfxVolume,
      winSoundVolume: controlSettings.winSoundVolume,
    });
    setSettingsOpen(false);
    if (resumeAfterSettingsRef.current) {
      resumeAfterSettingsRef.current = false;
      engineRef.current?.resumeGame();
    }
  }, [controlSettings.sfxVolume, controlSettings.winSoundVolume]);

  const handlePreviewSfx = useCallback((vol: number) => engineRef.current?.previewGameSound(vol), []);
  const handlePreviewWin = useCallback((vol: number) => engineRef.current?.previewWinSound(vol), []);
  const handleStopPreviewWin = useCallback(() => engineRef.current?.stopPreviewWinSound(), []);

  const handleOpenLoadout = useCallback(() => setLoadoutOpen(true), []);
  const handleCloseLoadout = useCallback(() => setLoadoutOpen(false), []);
  const handleSaveLoadout = useCallback((next: LoadoutSelection) => {
    setLoadout(next);
    saveLoadout(next);
    engineRef.current?.setLoadout(next);
    setLoadoutOpen(false);
    setLoadoutSavedToast(true);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setLoadoutSavedToast(false);
      toastTimerRef.current = null;
    }, 2000);
  }, []);
  const handleDeployWithLoadout = useCallback((next: LoadoutSelection) => {
    setLoadout(next);
    saveLoadout(next);
    engineRef.current?.setLoadout(next);
    setLoadoutOpen(false);
    if (detectTouchOrNarrow()) {
      void requestLandscapeMode();
    }
    setRunSummary(null);
    engineRef.current?.startGame();
  }, []);

  // Stable touch callbacks
  const handleTouchMove = useCallback((r: number, f: number) => engineRef.current?.setTouchMove(r, f), []);
  const handleTouchLook = useCallback((dx: number, dy: number) => engineRef.current?.addTouchLook(dx, dy), []);
  const handleTouchFire = useCallback((a: boolean) => engineRef.current?.setTouchFire(a), []);
  const handleTouchAimToggle = useCallback(() => {
    engineRef.current?.toggleTouchAim();
  }, []);
  const handleTouchCover = useCallback(() => engineRef.current?.triggerCoverToggle(), []);
  const handleTouchCrouch = useCallback(() => engineRef.current?.toggleCrouch(), []);
  const handleTouchJump = useCallback(() => engineRef.current?.triggerJump(), []);
  const handleTouchDash = useCallback(() => engineRef.current?.triggerDash(), []);
  const handleTouchReload = useCallback(() => engineRef.current?.triggerReload(), []);
  const handleTouchShieldAim = useCallback((a: boolean) => engineRef.current?.setShieldAiming(a), []);
  const handleTouchShieldCancel = useCallback(() => engineRef.current?.cancelShieldAim(), []);
  const handleTouchSwitch = useCallback(() => engineRef.current?.triggerSwitchWeapon(), []);
  const handleTouchPickup = useCallback(() => engineRef.current?.triggerPickupGun(), []);
  const handleTouchThrowAim = useCallback((a: boolean) => engineRef.current?.setThrowAiming(a), []);
  const handleTouchRevive = useCallback((a: boolean) => engineRef.current?.setTouchRevive(a), []);
  const handleSkipKillCam = useCallback(() => engineRef.current?.skipKillCam(), []);
  const handleSkipIntro = useCallback(() => engineRef.current?.skipIntro(), []);
  const handleSkipExtract = useCallback(() => engineRef.current?.skipExtract(), []);

  return (
    <main
      className={`landscape-stage${isPortrait ? ' landscape-stage--rotated' : ''}`}
      data-landscape-mode="permanent"
      data-rotated={isPortrait ? 'true' : 'false'}
    >
      {/* Isolated WebGL canvas host outside React HUD reconciliations */}
      <div
        ref={mountRef}
        data-testid="game-canvas-host"
        className="fixed inset-0 w-full h-full"
      />

      {hud.phase === 'title' && !loadoutOpen && !settingsOpen && !coopOpen && (
        <TitleScreen
          bestScore={hud.bestScore}
          loadoutLabel={`${WEAPONS[loadout.primary].shortLabel} · ${WEAPONS[loadout.secondary].shortLabel}`}
          onDeploy={handleDeploy}
          onOpenCoop={handleOpenCoop}
          onOpenLoadout={handleOpenLoadout}
          onOpenSettings={handleOpenSettings}
        />
      )}

      {hud.phase === 'playing' && (
        <>
          <HudOverlay
            hud={hud}
            coopHud={coopHud}
            minimapRef={minimapRef}
            crosshairRef={crosshairRef}
            damageVignetteRef={damageVignetteRef}
            hitArcLayerRef={hitArcLayerRef}
            enemyBarsLayerRef={enemyBarsLayerRef}
            showTouchControls={showTouchControls}
            onToggleTouch={handleToggleTouch}
            onOpenSettings={handleOpenSettings}
            onToggleMute={handleToggleMute}
            onPause={handlePause}
            onRestart={handleRestart}
            onSkipIntro={handleSkipIntro}
            onSkipExtract={handleSkipExtract}
          />
          {showTouchControls && !settingsOpen && !loadoutOpen && !coopOpen && (
            <TouchControls
              settings={controlSettings}
              landscapeRotated={isPortrait}
              inCover={hud.inCover}
              crouching={hud.crouching}
              aiming={hud.aiming}
              dashing={hud.dashing}
              dashCooldownRatio={hud.dashCooldownRatio}
              nearCoverPrompt={hud.nearCoverPrompt}
              weaponId={hud.weaponId}
              primaryWeaponId={hud.primaryWeaponId}
              secondaryWeaponId={hud.secondaryWeaponId}
              shieldsRemaining={hud.shieldsRemaining}
              aimingShield={hud.aimingShield}
              hasThrowableGun={hud.hasThrowableGun}
              nearPickupPrompt={hud.nearPickupPrompt}
              aimingThrow={hud.aimingThrow}
              canRevivePartner={Boolean(coopHud.active && coopHud.partner?.canRevive)}
              revivingPartner={coopHud.revivingPartner}
              reviveProgress={coopHud.revivingProgress}
              killCamActive={hud.killCamActive}
              introActive={hud.introActive}
              extractActive={hud.extractActive}
              onMove={handleTouchMove}
              onLook={handleTouchLook}
              onFire={handleTouchFire}
              onToggleAim={handleTouchAimToggle}
              onCover={handleTouchCover}
              onCrouch={handleTouchCrouch}
              onJump={handleTouchJump}
              onDash={handleTouchDash}
              onReload={handleTouchReload}
              onShieldAim={handleTouchShieldAim}
              onShieldCancel={handleTouchShieldCancel}
              onSwitchWeapon={handleTouchSwitch}
              onPickupGun={handleTouchPickup}
              onThrowAim={handleTouchThrowAim}
              onRevive={handleTouchRevive}
              onSkipKillCam={handleSkipKillCam}
              onSkipIntro={handleSkipIntro}
              onSkipExtract={handleSkipExtract}
            />
          )}
        </>
      )}

      {!settingsOpen && !loadoutOpen && !coopOpen && (
        <StatusModal
          phase={hud.phase}
          summary={runSummary}
          onResume={handleResume}
          onOpenLoadout={handleOpenLoadout}
          onOpenSettings={handleOpenSettings}
          onRestart={handleRestart}
          onTitle={handleTitle}
        />
      )}

      {coopOpen && (
        <CoopModal
          connectionStatus={coopStatus}
          room={coopRoom}
          session={coopSession}
          error={coopError}
          initialCode={initialInviteCode}
          onCreate={handleCoopCreate}
          onJoin={handleCoopJoin}
          onStart={handleCoopStart}
          onLeave={handleCoopLeave}
          onClose={handleCloseCoop}
        />
      )}

      {loadoutOpen && (
        <LoadoutModal
          initialLoadout={loadout}
          onSave={handleSaveLoadout}
          onDeploy={hud.phase === 'title' ? handleDeployWithLoadout : undefined}
          onClose={handleCloseLoadout}
        />
      )}

      {settingsOpen && (
        <ControlsSettingsModal
          initialSettings={controlSettings}
          landscapeRotated={isPortrait}
          onSave={handleSaveSettings}
          onCancel={handleCancelSettings}
          onPreviewSfx={handlePreviewSfx}
          onPreviewWin={handlePreviewWin}
          onStopPreviewWin={handleStopPreviewWin}
        />
      )}

      {loadoutSavedToast && (
        <div
          role="status"
          aria-live="polite"
          data-testid="loadout-saved-toast"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-4 py-1.5 font-display text-xs uppercase tracking-[0.16em] text-[#141311] bg-[#c7a762] shadow-lg pointer-events-none"
        >
          Loadout Saved · {WEAPONS[loadout.primary].shortLabel} · {WEAPONS[loadout.secondary].shortLabel}
        </div>
      )}

      {/* Golden-white beat-drop flash bridging helicopter ascent directly into the home screen */}
      <div
        ref={extractFlashRef}
        aria-hidden="true"
        className="fixed inset-0 z-40 pointer-events-none"
        style={{
          opacity: 0,
          background:
            'radial-gradient(circle at 50% 42%, #fffaf0 0%, #ffe6a8 45%, #d9a441 100%)',
          willChange: 'opacity',
        }}
      />
    </main>
  );
}
