import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CONTROL_BUTTON_IDS,
  createPresetSettings,
  sanitizeControlSettings,
} from './controlSettings';

test('default preset keeps all buttons inside viewport bounds', () => {
  const s = createPresetSettings('default');
  assert.equal(s.preset, 'default');
  assert.equal(s.floatingFire, true);
  assert.equal(s.aimSensitivity, 1);
  assert.equal(s.sfxVolume, 1);
  assert.equal(s.winSoundVolume, 0.75);
  for (const id of CONTROL_BUTTON_IDS) {
    const b = s.buttons[id];
    assert.ok(b.x >= 4 && b.x <= 96, `${id}.x out of bounds: ${b.x}`);
    assert.ok(b.y >= 8 && b.y <= 96, `${id}.y out of bounds: ${b.y}`);
    assert.ok(b.scale >= 0.65 && b.scale <= 1.55);
    assert.ok(b.opacity >= 0.3 && b.opacity <= 1);
  }
});

test('leftHanded preset mirrors joystick and fire button horizontally', () => {
  const def = createPresetSettings('default');
  const left = createPresetSettings('leftHanded');
  assert.equal(left.preset, 'leftHanded');
  assert.ok(left.buttons.joystick.x > 50);
  assert.ok(left.buttons.fire.x < 50);
  assert.ok(left.buttons.leftFire.x > 50);
  assert.equal(left.buttons.joystick.x, Math.round((100 - def.buttons.joystick.x) * 10) / 10);
  assert.equal(left.buttons.fire.x, Math.round((100 - def.buttons.fire.x) * 10) / 10);
  assert.equal(left.buttons.leftFire.x, Math.round((100 - def.buttons.leftFire.x) * 10) / 10);
});

test('compact preset scales down buttons relative to default', () => {
  const compact = createPresetSettings('compact');
  assert.equal(compact.preset, 'compact');
  assert.ok(compact.buttons.fire.scale < 1);
  assert.ok(compact.buttons.joystick.scale < 1);
});

test('sanitizeControlSettings clamps out-of-range values and handles corrupt input', () => {
  const fallback = sanitizeControlSettings(null);
  assert.equal(fallback.preset, 'default');

  const clamped = sanitizeControlSettings({
    aimSensitivity: 99,
    adsSensitivity: 0.01,
    fireAimSensitivity: 9,
    sfxVolume: 1.8,
    winSoundVolume: -0.4,
    floatingFire: 'bad',
    preset: 'unknown',
    buttons: {
      fire: { x: -50, y: 200, scale: 9, opacity: 0.05 },
      joystick: { x: 150, y: -20, scale: 0.1, opacity: 4 },
    },
  });
  assert.equal(clamped.aimSensitivity, 2.5);
  assert.equal(clamped.adsSensitivity, 0.2);
  assert.equal(clamped.fireAimSensitivity, 2.5);
  assert.equal(clamped.sfxVolume, 1);
  assert.equal(clamped.winSoundVolume, 0);
  assert.equal(clamped.floatingFire, true);
  assert.equal(clamped.preset, 'custom');
  assert.equal(clamped.buttons.fire.x, 4);
  assert.equal(clamped.buttons.fire.y, 96);
  assert.equal(clamped.buttons.fire.scale, 1.55);
  assert.equal(clamped.buttons.fire.opacity, 0.3);
  assert.equal(clamped.buttons.joystick.x, 94);
  assert.equal(clamped.buttons.joystick.y, 12);
  assert.equal(clamped.buttons.joystick.scale, 0.65);
  assert.equal(clamped.buttons.joystick.opacity, 1);
});
