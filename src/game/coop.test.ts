import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applySquadDamageResult,
  areAllPlayersDown,
  canReviveTeammate,
  clampPlayerWorldCoords,
  normalizeRoomCode,
  sanitizeCallsign,
  sanitizeWeaponId,
} from './coopTypes';

test('normalizeRoomCode validates 6-char unambiguous codes', () => {
  assert.equal(normalizeRoomCode('ab23cd'), 'AB23CD');
  assert.equal(normalizeRoomCode('AB01CD'), null);
  assert.equal(normalizeRoomCode(null), null);
});

test('sanitizeCallsign and sanitizeWeaponId constrain untrusted input', () => {
  assert.equal(sanitizeCallsign('<script>Ghost</script>'), 'scriptGhostscrip');
  assert.equal(sanitizeCallsign('!!!'), 'Operator');
  assert.equal(sanitizeWeaponId('sniper'), 'sniper');
  assert.equal(sanitizeWeaponId('bazooka'), 'carbine');
  assert.deepEqual(clampPlayerWorldCoords(999, -5, -999), { x: 45, y: 0, z: -55 });
});

test('squad downed, revive, and wipe helpers behave accurately', () => {
  assert.deepEqual(applySquadDamageResult(25, false, 40, true), { hp: 0, downed: true, defeated: false });
  assert.deepEqual(applySquadDamageResult(25, false, 40, false), { hp: 0, downed: false, defeated: true });
  assert.equal(canReviveTeammate(0, 0, false, 2.5, 0, true), true);
  assert.equal(canReviveTeammate(0, 0, false, 5.0, 0, true), false);
  assert.equal(areAllPlayersDown([{ hp: 0, downed: true, connected: true }, { hp: 80, downed: false, connected: true }]), false);
  assert.equal(areAllPlayersDown([{ hp: 0, downed: true, connected: true }, { hp: 0, downed: true, connected: true }]), true);
});
