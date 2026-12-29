export type ControlButtonId =
  | 'joystick'
  | 'fire'
  | 'leftFire'
  | 'jump'
  | 'reload'
  | 'swap'
  | 'cover'
  | 'crouch'
  | 'shield'
  | 'dash'
  | 'aim';

export interface ControlButtonLayout {
  /** Horizontal center position as viewport percentage (0..100). */
  x: number;
  /** Vertical center position as viewport percentage (0..100). */
  y: number;
  /** Uniform button size multiplier (0.65..1.55). */
  scale: number;
  /** Visual opacity (0.3..1.0). */
  opacity: number;
}

export type ControlPresetId = 'default' | 'leftHanded' | 'compact';

export interface ControlSettings {
  aimSensitivity: number;
  adsSensitivity: number;
  fireAimSensitivity: number;
  sfxVolume: number;
  winSoundVolume: number;
  floatingFire: boolean;
  preset: ControlPresetId | 'custom';
  buttons: Record<ControlButtonId, ControlButtonLayout>;
}

export const CONTROL_SETTINGS_STORAGE_KEY = 'bastion_zero_control_settings_v1';

export const CONTROL_BUTTON_META: Record<
  ControlButtonId,
  { label: string; shortLabel: string; baseSize: number }
> = {
  joystick: { label: 'Move Joystick', shortLabel: 'MOVE', baseSize: 118 },
  fire: { label: 'Fire & Aim', shortLabel: 'FIRE', baseSize: 78 },
  leftFire: { label: 'Left Fire', shortLabel: 'L-FIRE', baseSize: 58 },
  jump: { label: 'Jump', shortLabel: 'JUMP', baseSize: 46 },
  reload: { label: 'Reload', shortLabel: 'RELOAD', baseSize: 46 },
  swap: { label: 'Weapon Swap', shortLabel: 'SWAP', baseSize: 50 },
  cover: { label: 'Cover', shortLabel: 'COVER', baseSize: 48 },
  crouch: { label: 'Crouch', shortLabel: 'CROUCH', baseSize: 48 },
  shield: { label: 'Shield Wall', shortLabel: 'WALL', baseSize: 48 },
  dash: { label: 'Slide Dash', shortLabel: 'DASH', baseSize: 48 },
  aim: { label: 'Aim (ADS)', shortLabel: 'ADS', baseSize: 48 },
};

export const CONTROL_BUTTON_IDS: ControlButtonId[] = [
  'joystick',
  'fire',
  'leftFire',
  'jump',
  'reload',
  'swap',
  'cover',
  'crouch',
  'shield',
  'dash',
  'aim',
];

function cloneButtons(
  src: Record<ControlButtonId, ControlButtonLayout>
): Record<ControlButtonId, ControlButtonLayout> {
  return {
    joystick: { ...src.joystick },
    fire: { ...src.fire },
    leftFire: { ...src.leftFire },
    jump: { ...src.jump },
    reload: { ...src.reload },
    swap: { ...src.swap },
    cover: { ...src.cover },
    crouch: { ...src.crouch },
    shield: { ...src.shield },
    dash: { ...src.dash },
    aim: { ...src.aim },
  };
}

export const DEFAULT_BUTTON_LAYOUTS: Record<ControlButtonId, ControlButtonLayout> = {
  joystick: { x: 10.5, y: 78, scale: 1, opacity: 0.92 },
  fire: { x: 85.5, y: 69, scale: 1, opacity: 0.94 },
  leftFire: { x: 10.5, y: 44, scale: 1, opacity: 0.9 },
  jump: { x: 95, y: 56, scale: 1, opacity: 0.9 },
  reload: { x: 95, y: 72, scale: 1, opacity: 0.9 },
  aim: { x: 95, y: 89, scale: 1, opacity: 0.92 },
  cover: { x: 88, y: 89, scale: 1, opacity: 0.92 },
  crouch: { x: 80.5, y: 89, scale: 1, opacity: 0.92 },
  shield: { x: 73, y: 74, scale: 1, opacity: 0.94 },
  dash: { x: 73, y: 58, scale: 1, opacity: 0.94 },
  swap: { x: 73, y: 89, scale: 1, opacity: 0.92 },
};

export function createPresetSettings(preset: ControlPresetId): ControlSettings {
  if (preset === 'leftHanded') {
    const mirrored = cloneButtons(DEFAULT_BUTTON_LAYOUTS);
    for (const id of CONTROL_BUTTON_IDS) {
      mirrored[id].x = Math.round((100 - mirrored[id].x) * 10) / 10;
    }
    return {
      aimSensitivity: 1,
      adsSensitivity: 0.75,
      fireAimSensitivity: 1,
      sfxVolume: 1,
      winSoundVolume: 0.75,
      floatingFire: true,
      preset: 'leftHanded',
      buttons: mirrored,
    };
  }

  if (preset === 'compact') {
    const compact = cloneButtons(DEFAULT_BUTTON_LAYOUTS);
    compact.joystick = { x: 9, y: 81, scale: 0.84, opacity: 0.8 };
    compact.fire = { x: 88, y: 72, scale: 0.86, opacity: 0.84 };
    compact.leftFire = { x: 9, y: 46, scale: 0.84, opacity: 0.82 };
    compact.jump = { x: 95.5, y: 60, scale: 0.82, opacity: 0.78 };
    compact.reload = { x: 95.5, y: 74, scale: 0.82, opacity: 0.78 };
    compact.aim = { x: 95.5, y: 89.5, scale: 0.82, opacity: 0.8 };
    compact.cover = { x: 89.5, y: 89.5, scale: 0.82, opacity: 0.8 };
    compact.crouch = { x: 83.5, y: 89.5, scale: 0.82, opacity: 0.8 };
    compact.shield = { x: 77, y: 75, scale: 0.82, opacity: 0.82 };
    compact.dash = { x: 77, y: 60, scale: 0.82, opacity: 0.82 };
    compact.swap = { x: 77, y: 89.5, scale: 0.82, opacity: 0.8 };
    return {
      aimSensitivity: 1,
      adsSensitivity: 0.75,
      fireAimSensitivity: 1,
      sfxVolume: 1,
      winSoundVolume: 0.75,
      floatingFire: true,
      preset: 'compact',
      buttons: compact,
    };
  }

  return {
    aimSensitivity: 1,
    adsSensitivity: 0.75,
    fireAimSensitivity: 1,
    sfxVolume: 1,
    winSoundVolume: 0.75,
    floatingFire: true,
    preset: 'default',
    buttons: cloneButtons(DEFAULT_BUTTON_LAYOUTS),
  };
}

export function clampNum(val: number, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

export function clampButtonLayout(
  id: ControlButtonId,
  layout: Partial<ControlButtonLayout> | undefined
): ControlButtonLayout {
  const def = DEFAULT_BUTTON_LAYOUTS[id];
  const minMarginX = id === 'joystick' ? 6 : 4;
  const minMarginY = id === 'joystick' ? 12 : 8;
  return {
    x: Math.round(clampNum(layout?.x ?? def.x, minMarginX, 100 - minMarginX, def.x) * 10) / 10,
    y: Math.round(clampNum(layout?.y ?? def.y, minMarginY, 96, def.y) * 10) / 10,
    scale: Math.round(clampNum(layout?.scale ?? def.scale, 0.65, 1.55, def.scale) * 100) / 100,
    opacity: Math.round(clampNum(layout?.opacity ?? def.opacity, 0.3, 1.0, def.opacity) * 100) / 100,
  };
}

export function sanitizeControlSettings(raw: unknown): ControlSettings {
  const defaults = createPresetSettings('default');
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Partial<ControlSettings>;
  const rawButtons = (obj.buttons && typeof obj.buttons === 'object' ? obj.buttons : {}) as Partial<
    Record<ControlButtonId, Partial<ControlButtonLayout>>
  >;

  const buttons = {} as Record<ControlButtonId, ControlButtonLayout>;
  for (const id of CONTROL_BUTTON_IDS) {
    buttons[id] = clampButtonLayout(id, rawButtons[id]);
  }

  const preset =
    obj.preset === 'default' ||
    obj.preset === 'leftHanded' ||
    obj.preset === 'compact' ||
    obj.preset === 'custom'
      ? obj.preset
      : 'custom';

  return {
    aimSensitivity: Math.round(clampNum(obj.aimSensitivity ?? 1, 0.3, 2.5, 1) * 100) / 100,
    adsSensitivity: Math.round(clampNum(obj.adsSensitivity ?? 0.75, 0.2, 2.0, 0.75) * 100) / 100,
    fireAimSensitivity: Math.round(clampNum(obj.fireAimSensitivity ?? 1, 0.3, 2.5, 1) * 100) / 100,
    sfxVolume: Math.round(clampNum(obj.sfxVolume ?? 1, 0, 1, 1) * 100) / 100,
    winSoundVolume: Math.round(clampNum(obj.winSoundVolume ?? 0.75, 0, 1, 0.75) * 100) / 100,
    floatingFire: typeof obj.floatingFire === 'boolean' ? obj.floatingFire : true,
    preset,
    buttons,
  };
}

export function cloneControlSettings(settings: ControlSettings): ControlSettings {
  return {
    aimSensitivity: settings.aimSensitivity,
    adsSensitivity: settings.adsSensitivity,
    fireAimSensitivity: settings.fireAimSensitivity,
    sfxVolume: settings.sfxVolume,
    winSoundVolume: settings.winSoundVolume,
    floatingFire: settings.floatingFire,
    preset: settings.preset,
    buttons: cloneButtons(settings.buttons),
  };
}

export function loadControlSettings(): ControlSettings {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return createPresetSettings('default');
    }
    const raw = window.localStorage.getItem(CONTROL_SETTINGS_STORAGE_KEY);
    if (!raw) return createPresetSettings('default');
    return sanitizeControlSettings(JSON.parse(raw));
  } catch {
    return createPresetSettings('default');
  }
}

export function saveControlSettings(settings: ControlSettings): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const clean = sanitizeControlSettings(settings);
    window.localStorage.setItem(CONTROL_SETTINGS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}
