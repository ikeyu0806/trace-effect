import { describe, expect, it } from 'vitest';
import { BEAMS_PER_RIG, beamPose, LASER_RIGS } from './clubLights';

describe('club lasers', () => {
  it('moves continuously, including across beats and pattern changes', () => {
    for (let rig = 0; rig < LASER_RIGS; rig += 1) {
      for (let beam = 0; beam < BEAMS_PER_RIG; beam += 1) {
        let previous = beamPose(0, 0, rig, beam).angle;
        for (let beat = 0.01; beat < 200; beat += 0.01) {
          const { angle } = beamPose(beat, 0, rig, beam);
          expect(Math.abs(angle - previous)).toBeLessThan(0.08);
          previous = angle;
        }
      }
    }
  });

  it('brightens with the pulse but never blacks out', () => {
    expect(beamPose(3, 0, 0, 0).gain).toBeGreaterThan(0.3);
    expect(beamPose(3, 1, 0, 0).gain).toBe(1);
  });
});
