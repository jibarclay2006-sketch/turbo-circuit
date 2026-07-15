export const TAU = Math.PI * 2;

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const lerp = (a, b, t) => a + (b - a) * t;
export const mod = (value, divisor) => ((value % divisor) + divisor) % divisor;

export function normalizeAngle(angle) {
  return mod(angle + Math.PI, TAU) - Math.PI;
}

export function lerpAngle(from, to, t) {
  return from + normalizeAngle(to - from) * t;
}

export function wrappedDelta(previous, next, length) {
  let delta = next - previous;
  if (delta > length / 2) delta -= length;
  if (delta < -length / 2) delta += length;
  return delta;
}

export function distanceSquared(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

export function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

export function buildTrack(config, samplesPerSegment = 34) {
  const points = config.points.map(([x, y]) => ({ x, y }));
  const samples = [];

  for (let segment = 0; segment < points.length; segment += 1) {
    const p0 = points[mod(segment - 1, points.length)];
    const p1 = points[segment];
    const p2 = points[mod(segment + 1, points.length)];
    const p3 = points[mod(segment + 2, points.length)];

    for (let step = 0; step < samplesPerSegment; step += 1) {
      samples.push(catmullRom(p0, p1, p2, p3, step / samplesPerSegment));
    }
  }

  let distance = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const current = samples[index];
    const previous = samples[mod(index - 1, samples.length)];
    const next = samples[mod(index + 1, samples.length)];
    const tangentLength = Math.hypot(next.x - previous.x, next.y - previous.y) || 1;
    const tangentX = (next.x - previous.x) / tangentLength;
    const tangentY = (next.y - previous.y) / tangentLength;
    if (index > 0) distance += Math.hypot(current.x - samples[index - 1].x, current.y - samples[index - 1].y);
    Object.assign(current, {
      index,
      tangentX,
      tangentY,
      normalX: -tangentY,
      normalY: tangentX,
      distance,
      angle: Math.atan2(tangentY, tangentX),
    });
  }

  const closingLength = Math.hypot(
    samples[0].x - samples.at(-1).x,
    samples[0].y - samples.at(-1).y,
  );

  return {
    ...config,
    samples,
    totalLength: distance + closingLength,
  };
}

export function nearestSample(track, position, hint = null, searchRadius = 32) {
  const { samples } = track;
  let bestIndex = 0;
  let bestDistanceSquared = Infinity;

  if (hint === null || hint === undefined) {
    for (let index = 0; index < samples.length; index += 1) {
      const candidateDistance = distanceSquared(position, samples[index]);
      if (candidateDistance < bestDistanceSquared) {
        bestDistanceSquared = candidateDistance;
        bestIndex = index;
      }
    }
  } else {
    for (let offset = -searchRadius; offset <= searchRadius; offset += 1) {
      const index = mod(hint + offset, samples.length);
      const candidateDistance = distanceSquared(position, samples[index]);
      if (candidateDistance < bestDistanceSquared) {
        bestDistanceSquared = candidateDistance;
        bestIndex = index;
      }
    }
  }

  return {
    index: bestIndex,
    sample: samples[bestIndex],
    distance: Math.sqrt(bestDistanceSquared),
  };
}

export function formatTime(seconds, includeMinutes = true) {
  if (!Number.isFinite(seconds) || seconds < 0) return includeMinutes ? "--:--.---" : "--.---";
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds - minutes * 60;
  if (!includeMinutes && minutes === 0) return remainder.toFixed(3).padStart(6, "0");
  return `${String(minutes).padStart(2, "0")}:${remainder.toFixed(3).padStart(6, "0")}`;
}

export function ordinal(value) {
  const remainder100 = value % 100;
  if (remainder100 >= 11 && remainder100 <= 13) return `${value}th`;
  if (value % 10 === 1) return `${value}st`;
  if (value % 10 === 2) return `${value}nd`;
  if (value % 10 === 3) return `${value}rd`;
  return `${value}th`;
}

export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export const TRACKS = [
  {
    id: "sunset",
    name: "Sunset Loop",
    subtitle: "Fast, flowing, forgiving",
    difficulty: 1,
    laps: 3,
    roadWidth: 218,
    parTime: 46,
    seed: 144,
    points: [
      [0, -650],
      [430, -585],
      [740, -300],
      [790, 140],
      [590, 500],
      [170, 665],
      [-300, 620],
      [-690, 390],
      [-790, -30],
      [-645, -420],
      [-320, -620],
    ],
    boostPads: [0.16, 0.52, 0.82],
    theme: {
      ground: "#171226",
      groundAlt: "#24163b",
      road: "#353a48",
      roadEdge: "#161a24",
      line: "rgba(255,255,255,.19)",
      curbA: "#ff4d6d",
      curbB: "#fff1d6",
      glow: "#ff8a5c",
      scenery: "city",
    },
  },
  {
    id: "harbor",
    name: "Harbor Run",
    subtitle: "Long straights, sharp braking",
    difficulty: 2,
    laps: 3,
    roadWidth: 202,
    parTime: 51,
    seed: 808,
    points: [
      [-120, -690],
      [420, -650],
      [770, -390],
      [500, -120],
      [780, 230],
      [530, 610],
      [70, 700],
      [-210, 390],
      [-650, 560],
      [-820, 150],
      [-650, -210],
      [-760, -560],
    ],
    boostPads: [0.08, 0.45, 0.74],
    theme: {
      ground: "#071b2c",
      groundAlt: "#0b3044",
      road: "#303b45",
      roadEdge: "#0b1219",
      line: "rgba(210,245,255,.2)",
      curbA: "#00d9ff",
      curbB: "#f3fdff",
      glow: "#00e5ff",
      scenery: "harbor",
    },
  },
  {
    id: "alpine",
    name: "Alpine Rush",
    subtitle: "Technical corners, narrow road",
    difficulty: 3,
    laps: 4,
    roadWidth: 184,
    parTime: 48,
    seed: 316,
    points: [
      [20, -680],
      [390, -590],
      [700, -340],
      [510, -80],
      [740, 180],
      [480, 560],
      [110, 430],
      [-160, 680],
      [-580, 500],
      [-720, 130],
      [-430, -70],
      [-720, -380],
      [-340, -640],
    ],
    boostPads: [0.12, 0.39, 0.68, 0.9],
    theme: {
      ground: "#10251d",
      groundAlt: "#19362a",
      road: "#3b4044",
      roadEdge: "#101512",
      line: "rgba(255,255,255,.18)",
      curbA: "#9cff57",
      curbB: "#f5ffe9",
      glow: "#b6ff5c",
      scenery: "alpine",
    },
  },
];

export const CAR_COLORS = ["#ff3d68", "#00d9ff", "#ffd447", "#a8ff60", "#b770ff", "#ff8b3d"];

