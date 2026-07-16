import test from "node:test";
import assert from "node:assert/strict";
import {
  EVENT_MODES,
  TRACKS,
  buildTrack,
  calculateEventStars,
  careerRank,
  careerStars,
  clamp,
  eventLaps,
  formatTime,
  isTrackUnlocked,
  nearestSample,
  normalizeAngle,
  ordinal,
  timeTrialTargets,
  trackStars,
  wrappedDelta,
} from "../src/core.js";

test("track generation creates a smooth closed circuit", () => {
  const track = buildTrack(TRACKS[0], 20);
  assert.equal(track.samples.length, TRACKS[0].points.length * 20);
  assert.ok(track.totalLength > 3000);
  assert.ok(track.samples.every((sample) => Math.abs(Math.hypot(sample.tangentX, sample.tangentY) - 1) < 1e-8));
  const closingGap = Math.hypot(
    track.samples[0].x - track.samples.at(-1).x,
    track.samples[0].y - track.samples.at(-1).y,
  );
  assert.ok(closingGap < 60);
});

test("career ships nine large, distinct technical circuits", () => {
  assert.equal(TRACKS.length, 9);
  assert.equal(new Set(TRACKS.map((track) => track.id)).size, TRACKS.length);
  const builtTracks = TRACKS.map((config) => buildTrack(config, 18));
  assert.ok(builtTracks.every((track) => track.totalLength > 9000));
  assert.ok(builtTracks.at(-1).totalLength > builtTracks[0].totalLength * 2.7);
  assert.ok(builtTracks.every((track) => track.bounds.width > 2500 && track.bounds.height > 1800));
  assert.deepEqual(TRACKS.slice(0, 3).map((track) => track.unlockStars), [0, 0, 0]);
  assert.ok(TRACKS.every((track, index) => index === 0 || track.unlockStars >= TRACKS[index - 1].unlockStars));
});

test("nearest sample works globally and around a wrapped hint", () => {
  const track = buildTrack(TRACKS[1], 16);
  const target = track.samples[3];
  assert.equal(nearestSample(track, target).index, 3);
  assert.equal(nearestSample(track, target, track.samples.length - 2, 8).index, 3);
});

test("wrapped progress delta crosses the start line correctly", () => {
  assert.equal(wrappedDelta(98, 2, 100), 4);
  assert.equal(wrappedDelta(2, 98, 100), -4);
  assert.equal(wrappedDelta(20, 25, 100), 5);
});

test("formatting and utility helpers are stable", () => {
  assert.equal(clamp(12, 0, 10), 10);
  assert.equal(formatTime(72.345), "01:12.345");
  assert.equal(formatTime(8.2, false), "08.200");
  assert.equal(ordinal(1), "1st");
  assert.equal(ordinal(12), "12th");
  assert.equal(ordinal(23), "23rd");
  assert.ok(Math.abs(normalizeAngle(Math.PI * 3) + Math.PI) < 1e-8);
});

test("event modes, stars, ranks, and unlocks form a complete progression", () => {
  assert.deepEqual(EVENT_MODES.map((mode) => mode.id), ["race", "time-trial", "endurance"]);
  assert.equal(eventLaps(TRACKS[0], "time-trial"), 1);
  assert.equal(eventLaps(TRACKS[0], "race"), 2);
  assert.equal(eventLaps(TRACKS[0], "endurance"), 3);

  const targets = timeTrialTargets(TRACKS[0]);
  assert.equal(calculateEventStars("time-trial", 1, targets.gold, TRACKS[0]), 3);
  assert.equal(calculateEventStars("time-trial", 1, targets.silver, TRACKS[0]), 2);
  assert.equal(calculateEventStars("time-trial", 1, targets.bronze + 10, TRACKS[0]), 1);
  assert.equal(calculateEventStars("race", 1, 100, TRACKS[0]), 3);
  assert.equal(calculateEventStars("race", 3, 100, TRACKS[0]), 2);
  assert.equal(calculateEventStars("race", 8, 100, TRACKS[0]), 1);

  const records = {
    sunset: { modeStars: { race: 3, "time-trial": 2, endurance: 1 } },
    harbor: { modeStars: { race: 2 } },
  };
  assert.equal(trackStars(records.sunset), 6);
  assert.equal(careerStars(records), 8);
  assert.equal(careerRank(8).name, "CONTENDER");
  assert.equal(isTrackUnlocked(TRACKS[3], 3), true);
  assert.equal(isTrackUnlocked(TRACKS[8], 27), false);
});
