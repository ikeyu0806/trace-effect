import { describe, expect, it } from 'vitest';
import { GAME_CONFIG } from '../config';
import { beatAt, beatPulse, BEATS_PER_BAR, BPM, grooveAt, SECONDS_PER_BEAT, sectionAt, STEPS_PER_BAR, stepsToSchedule, stepTime } from './beat';

describe('beat clock', () => {
  it('fits the flight into exactly 48 bars', () => {
    expect(beatAt(GAME_CONFIG.flightDuration + 1e-6)).toMatchObject({ index: 192, bar: 48 });
  });

  it('stays below three pulses per second', () => {
    expect(BPM / 60).toBeLessThan(3);
  });

  it('splits audio time into index, phase and bar', () => {
    const position = beatAt(SECONDS_PER_BEAT * 5.25);
    expect(position).toMatchObject({ index: 5, bar: 1 });
    expect(position.phase).toBeCloseTo(0.25);
    expect(beatAt(-1)).toMatchObject({ beat: 0, index: 0, phase: 0 });
  });

  it('puts every kick step on the beat that drives the visuals', () => {
    for (let beat = 0; beat < 200; beat += 1) expect(stepTime(beat * 4)).toBeCloseTo(beat * SECONDS_PER_BEAT, 8);
  });
});

describe('pulse', () => {
  it('has one peak just after the beat and vanishes before the next', () => {
    const samples = Array.from({ length: 200 }, (_, index) => beatPulse(index / 200));
    const peak = samples.indexOf(Math.max(...samples));
    expect(peak / 200).toBeLessThan(0.1);
    expect(samples[0]).toBe(0);
    expect(samples[199]).toBeLessThan(0.01);
    for (let index = peak + 1; index < 200; index += 1) expect(samples[index]).toBeLessThan(samples[index - 1]);
  });

  it('does not pulse in the break, where the kick drops out', () => {
    const section = sectionAt(22);
    expect(section.kick).toBe(false);
    expect(grooveAt((22 * BEATS_PER_BAR + 0.08) * SECONDS_PER_BEAT)).toMatchObject({ pulse: 0, active: true });
    expect(grooveAt((26 * BEATS_PER_BAR + 0.08) * SECONDS_PER_BEAT).pulse).toBeGreaterThan(0.8);
  });

  it('keeps the last section when the flight runs past the song', () => {
    expect(sectionAt(500).id).toBe('peak');
  });
});

describe('scheduling', () => {
  it('schedules each step once across consecutive ticks', () => {
    const played: number[] = [];
    let nextStep = 0;
    for (let now = 0; now < 4; now += 0.025) {
      const result = stepsToSchedule(nextStep, now, 0.2);
      played.push(...result.steps);
      nextStep = result.nextStep;
    }
    expect(played).toEqual(Array.from({ length: played.length }, (_, index) => index));
    expect(played.length).toBeGreaterThan(STEPS_PER_BAR * 2);
  });

  it('skips steps missed during a stall instead of bunching them', () => {
    const { steps } = stepsToSchedule(0, 2, 0.2);
    expect(steps.length).toBeLessThanOrEqual(2);
    for (const step of steps) expect(stepTime(step)).toBeGreaterThanOrEqual(2);
  });
});
