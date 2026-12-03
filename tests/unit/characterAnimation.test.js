import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  CAST_DURATION,
  broomFlight,
  castCurve,
  walkGait,
} from '../../src/player/characterAnimation.js';
import { WizardModel } from '../../src/player/WizardModel.js';
import { RiggedModelAdapter } from '../../src/studio/RiggedModelAdapter.js';

describe('Character animation curves', () => {
  it('uses a fast, reactive cast with anticipation and extension', () => {
    assert.ok(CAST_DURATION < 0.3, 'cast must be reactive');
    const start = castCurve(0);
    const windup = castCurve(CAST_DURATION * 0.09);
    const impact = castCurve(0.5);
    assert.equal(start.thrust, 0);
    assert.ok(windup.windup > 0, 'wind-up should pull back');
    assert.ok(windup.thrust < 0, 'wind-up should retract the wand');
    assert.ok(impact.thrust > 0.8, 'release should snap out quickly');
    assert.equal(castCurve(1).thrust, 0);
  });

  it('reads as a feminine walk: narrow stride, hip sway, torso counter-shift', () => {
    const gait = walkGait(Math.PI / 2, 0.85);
    assert.ok(Math.abs(gait.hipSway) > 0.01, 'hips should sway laterally');
    assert.ok(Math.abs(gait.torsoTilt) > 0.01, 'torso should counter-shift');
    assert.ok(Math.abs(gait.armSwing) < Math.abs(gait.swing) * 0.6, 'arms should swing less');
    assert.ok(gait.kneeL > 0 && gait.kneeR >= 0, 'knees should lift softly');
  });

  it('interprets the broom as a seated astride pose', () => {
    const fly = broomFlight(0, 0.8, 6);
    assert.ok(fly.hipY < 0, 'rider should drop onto the broom');
    assert.ok(fly.armL < 0 && fly.armR < 0, 'hands should reach to the handle');
    assert.ok(fly.thighOutL * fly.thighOutR < 0, 'thighs should open across the shaft');
    assert.ok(fly.broomPitch < 0, 'climbing should lift the broom nose');
    const dive = broomFlight(0, 0.8, -8);
    assert.ok(dive.broomPitch > fly.broomPitch, 'diving should pitch the broom nose down');
  });
});

describe('Character models use the shared curves', () => {
  it('drives a faster wand attack on the procedural wizard', () => {
    const model = new WizardModel({}, { broom: true });
    model.triggerCast();
    assert.equal(model._castTimer, CAST_DURATION);
    model.animate(0.16, { mode: 'idle', speed01: 0 });
    assert.ok(model.armR.shoulder.rotation.x < -1.0, 'attack should already snap the wand forward');
    model.animate(CAST_DURATION + 0.01, { mode: 'idle', speed01: 0 });
    assert.equal(model._castTimer, 0);
    model.dispose();
  });

  it('seats and banks the broom pose', () => {
    const model = new WizardModel({}, { broom: true });
    const restY = model.hips.position.y;
    model.animate(0.2, { mode: 'fly', speed01: 0.8, airV: 0 });
    assert.ok(model.broom.visible, 'broom should appear while flying');
    assert.ok(model.hips.position.y < restY - 0.05, 'rider should sit lower');
    assert.ok(model.legL.hip.rotation.z < model.legR.hip.rotation.z, 'legs should straddle the broom');
    assert.ok(model.armL.shoulder.rotation.x < -0.7, 'arms should reach forward');
    model.dispose();
  });

  it('keeps skeleton-less rigged animation alive through cast state', () => {
    const adapter = new RiggedModelAdapter(new THREE.Group(), { broom: true });
    adapter.triggerCast();
    adapter.animate(0.05, { mode: 'idle', speed01: 0 });
    assert.ok(adapter._castTimer > 0);
    assert.ok(adapter._castTimer <= CAST_DURATION);
    adapter.animate(CAST_DURATION + 0.01, { mode: 'idle', speed01: 0 });
    assert.equal(adapter._castTimer, 0);
    adapter.dispose();
  });
});