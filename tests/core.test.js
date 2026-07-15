import test from "node:test";
import assert from "node:assert/strict";
import {
  TRACKS,
  buildTrack,
  clamp,
  formatTime,
  nearestSample,
  normalizeAngle,
  ordinal,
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
