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

export function buildTrack(config, samplesPerSegment = config.samplesPerSegment || 44) {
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

  const xs = samples.map((sample) => sample.x);
  const ys = samples.map((sample) => sample.y);
  const bounds = {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
  bounds.width = bounds.maxX - bounds.minX;
  bounds.height = bounds.maxY - bounds.minY;
  bounds.centerX = (bounds.minX + bounds.maxX) / 2;
  bounds.centerY = (bounds.minY + bounds.maxY) / 2;

  for (let index = 0; index < samples.length; index += 1) {
    const before = samples[mod(index - 2, samples.length)];
    const after = samples[mod(index + 2, samples.length)];
    samples[index].curvature = Math.abs(normalizeAngle(after.angle - before.angle));
  }

  return {
    ...config,
    samples,
    totalLength: distance + closingLength,
    bounds,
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

function radialPoints(radii, scaleX = 1, scaleY = 1, rotation = -Math.PI / 2, warp = 0) {
  return radii.map((radius, index) => {
    const angle = rotation + (index / radii.length) * TAU;
    const warpedRadius = radius + Math.sin(angle * 3 + 0.4) * warp;
    return [
      Math.round(Math.cos(angle) * warpedRadius * scaleX),
      Math.round(Math.sin(angle) * warpedRadius * scaleY),
    ];
  });
}

export const TRACKS = [
  {
    id: "sunset",
    name: "Sunset Loop",
    subtitle: "High-speed sweepers and a closing chicane",
    cup: "IGNITION CUP",
    level: 1,
    unlockStars: 0,
    difficulty: 1,
    laps: 2,
    roadWidth: 188,
    parTime: 35,
    seed: 144,
    points: radialPoints([1320, 1400, 1260, 1480, 1360, 1510, 1290, 1460, 1370, 1510, 1270, 1440, 1340, 1490, 1250, 1400], 1.24, 0.88, -Math.PI / 2, 35),
    boostPads: [0.1, 0.34, 0.58, 0.82],
    art: ["#67294f", "#f06c57", "#261636"],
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
    subtitle: "Dockside switchbacks and heavy braking",
    cup: "IGNITION CUP",
    level: 2,
    unlockStars: 0,
    difficulty: 2,
    laps: 2,
    roadWidth: 174,
    parTime: 52,
    seed: 808,
    points: radialPoints([1450, 1540, 1080, 1520, 1210, 1630, 1120, 1490, 1350, 1590, 1070, 1530, 1180, 1610, 1110, 1500, 1320, 1570], 1.12, 0.98, -Math.PI / 2 - 0.08, 55),
    boostPads: [0.07, 0.28, 0.49, 0.7, 0.9],
    art: ["#06354f", "#0684a0", "#072238"],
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
    subtitle: "Narrow climbs, hairpins, no easy sectors",
    cup: "IGNITION CUP",
    level: 3,
    unlockStars: 0,
    difficulty: 3,
    laps: 2,
    roadWidth: 158,
    parTime: 64,
    seed: 316,
    points: radialPoints([1510, 1190, 1660, 1010, 1580, 1110, 1700, 1060, 1540, 1160, 1640, 980, 1590, 1080, 1690, 1030, 1560, 1140, 1650, 1050], 1.04, 1.02, -Math.PI / 2 + 0.04, 65),
    boostPads: [0.13, 0.36, 0.61, 0.84],
    art: ["#345532", "#9ccf66", "#183026"],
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
  {
    id: "neon-serpent",
    name: "Neon Serpent",
    subtitle: "A relentless chain of esses after dark",
    cup: "VELOCITY CUP",
    level: 4,
    unlockStars: 3,
    difficulty: 3,
    laps: 2,
    roadWidth: 164,
    parTime: 73,
    seed: 1217,
    points: radialPoints([1380, 1640, 1120, 1730, 1050, 1600, 1260, 1760, 1090, 1660, 1180, 1700, 1070, 1620, 1280, 1740, 1030, 1680, 1150, 1710, 1100, 1590], 1.3, 0.8, -Math.PI / 2 - 0.03, 80),
    boostPads: [0.08, 0.25, 0.43, 0.63, 0.82],
    art: ["#17063e", "#e12cff", "#07172f"],
    theme: {
      ground: "#08051b", groundAlt: "#171044", road: "#292b3d", roadEdge: "#070711",
      line: "rgba(218,227,255,.18)", curbA: "#ee37ff", curbB: "#45eaff", glow: "#db3cff", scenery: "neon",
    },
  },
  {
    id: "canyon-crown",
    name: "Canyon Crown",
    subtitle: "Blind crests, tightening bends, desert heat",
    cup: "VELOCITY CUP",
    level: 5,
    unlockStars: 6,
    difficulty: 4,
    laps: 2,
    roadWidth: 154,
    parTime: 68,
    seed: 2401,
    points: radialPoints([1660, 1280, 1770, 1110, 1690, 1230, 1810, 1060, 1610, 1360, 1750, 1090, 1680, 1210, 1790, 1040, 1640, 1320, 1730, 1140], 1.12, 0.94, -Math.PI / 2 + 0.07, 95),
    boostPads: [0.11, 0.31, 0.52, 0.76, 0.93],
    art: ["#4b1f18", "#e37432", "#24130f"],
    theme: {
      ground: "#2a1612", groundAlt: "#4a2519", road: "#3e3b3c", roadEdge: "#17100f",
      line: "rgba(255,235,205,.18)", curbA: "#ff6b2c", curbB: "#ffe3bd", glow: "#ff7a32", scenery: "desert",
    },
  },
  {
    id: "metro-maze",
    name: "Metro Maze",
    subtitle: "Twenty-four corners through the city core",
    cup: "VELOCITY CUP",
    level: 6,
    unlockStars: 10,
    difficulty: 4,
    laps: 2,
    roadWidth: 150,
    parTime: 84,
    seed: 6011,
    points: radialPoints([1510, 1810, 1080, 1690, 1170, 1880, 1030, 1730, 1250, 1840, 1060, 1650, 1320, 1800, 1010, 1710, 1210, 1870, 1050, 1760, 1280, 1820, 1090, 1680], 1.1, 1, -Math.PI / 2 - 0.05, 90),
    boostPads: [0.06, 0.22, 0.4, 0.58, 0.73, 0.9],
    art: ["#16213d", "#5577ff", "#090d1d"],
    theme: {
      ground: "#0c1122", groundAlt: "#1b2749", road: "#303645", roadEdge: "#080b12",
      line: "rgba(220,230,255,.18)", curbA: "#5e79ff", curbB: "#f3f6ff", glow: "#6482ff", scenery: "city",
    },
  },
  {
    id: "frostbite",
    name: "Frostbite Summit",
    subtitle: "Low grip and razor-thin mountain switchbacks",
    cup: "APEX CUP",
    level: 7,
    unlockStars: 15,
    difficulty: 5,
    laps: 2,
    roadWidth: 142,
    parTime: 88,
    seed: 7717,
    points: radialPoints([1760, 1190, 1850, 990, 1710, 1110, 1910, 960, 1680, 1240, 1830, 1020, 1750, 1080, 1890, 940, 1700, 1210, 1810, 1040, 1780, 1130], 1.04, 1.05, -Math.PI / 2 + 0.02, 110),
    boostPads: [0.09, 0.3, 0.5, 0.71, 0.89],
    art: ["#24445e", "#bcecff", "#132534"],
    theme: {
      ground: "#172b37", groundAlt: "#284b5b", road: "#48515a", roadEdge: "#101a20",
      line: "rgba(245,253,255,.2)", curbA: "#79ddff", curbB: "#ffffff", glow: "#8ce6ff", scenery: "snow",
    },
  },
  {
    id: "volcanic-rift",
    name: "Volcanic Rift",
    subtitle: "Fast commitment between brutal lava hairpins",
    cup: "APEX CUP",
    level: 8,
    unlockStars: 21,
    difficulty: 5,
    laps: 2,
    roadWidth: 140,
    parTime: 108,
    seed: 8808,
    points: radialPoints([1840, 1070, 1940, 920, 1770, 1010, 1990, 900, 1730, 1180, 1910, 940, 1810, 990, 1970, 880, 1750, 1140, 1880, 960, 1860, 1030, 1950, 910], 1.08, 0.98, -Math.PI / 2 - 0.03, 120),
    boostPads: [0.07, 0.24, 0.42, 0.6, 0.78, 0.94],
    art: ["#3b0a0b", "#ff4b20", "#160708"],
    theme: {
      ground: "#210b0b", groundAlt: "#481315", road: "#403b3e", roadEdge: "#120506",
      line: "rgba(255,220,205,.16)", curbA: "#ff3e1c", curbB: "#ffd0a8", glow: "#ff4a22", scenery: "lava",
    },
  },
  {
    id: "midnight-infinity",
    name: "Midnight Infinity",
    subtitle: "The final exam: twenty-eight corners, zero mercy",
    cup: "APEX CUP",
    level: 9,
    unlockStars: 28,
    difficulty: 5,
    laps: 2,
    roadWidth: 136,
    parTime: 138,
    seed: 9991,
    points: radialPoints([1700, 2050, 1010, 1870, 920, 1990, 1080, 2100, 960, 1830, 1140, 2020, 900, 1910, 1030, 2070, 940, 1850, 1120, 2040, 880, 1940, 1050, 2090, 930, 1880, 1160, 2000], 1.12, 0.92, -Math.PI / 2 + 0.01, 130),
    boostPads: [0.05, 0.19, 0.34, 0.49, 0.64, 0.8, 0.94],
    art: ["#120a2e", "#ff2f76", "#05040e"],
    theme: {
      ground: "#080611", groundAlt: "#201036", road: "#2f303d", roadEdge: "#05040a",
      line: "rgba(240,235,255,.18)", curbA: "#ff326f", curbB: "#8a65ff", glow: "#ff3677", scenery: "neon",
    },
  },
];

export const CAR_COLORS = ["#ff3d68", "#00d9ff", "#ffd447", "#a8ff60", "#b770ff", "#ff8b3d"];

export const EVENT_MODES = Object.freeze([
  { id: "race", name: "Grand Prix", shortName: "GP", description: "8-car circuit race" },
  { id: "time-trial", name: "Time Attack", shortName: "TIME", description: "One lap against the clock" },
  { id: "endurance", name: "Endurance", shortName: "END", description: "Extra lap, faster rivals" },
]);

export function eventLaps(track, mode) {
  if (mode === "time-trial") return 1;
  if (mode === "endurance") return track.laps + 1;
  return track.laps;
}

export function timeTrialTargets(track) {
  return {
    gold: track.parTime,
    silver: track.parTime * 1.14,
    bronze: track.parTime * 1.32,
  };
}

export function calculateEventStars(mode, position, finishTime, track) {
  if (!Number.isFinite(finishTime) || finishTime <= 0) return 0;
  if (mode === "time-trial") {
    const targets = timeTrialTargets(track);
    if (finishTime <= targets.gold) return 3;
    if (finishTime <= targets.silver) return 2;
    return 1;
  }
  if (position === 1) return 3;
  if (position <= 3) return 2;
  return 1;
}

export function trackStars(record = {}) {
  const modeStars = record.modeStars || {};
  return EVENT_MODES.reduce((total, mode) => total + clamp(Number(modeStars[mode.id]) || 0, 0, 3), 0);
}

export function careerStars(records = {}, tracks = TRACKS) {
  return tracks.reduce((total, track) => total + trackStars(records[track.id]), 0);
}

export function careerRank(stars) {
  const ranks = [
    { stars: 0, name: "ROOKIE" },
    { stars: 3, name: "STREET RACER" },
    { stars: 8, name: "CONTENDER" },
    { stars: 15, name: "PRO" },
    { stars: 24, name: "ELITE" },
    { stars: 36, name: "APEX" },
    { stars: 54, name: "LEGEND" },
  ];
  let current = ranks[0];
  let next = null;
  for (const rank of ranks) {
    if (stars >= rank.stars) current = rank;
    else { next = rank; break; }
  }
  return { ...current, next };
}

export function isTrackUnlocked(track, stars) {
  return stars >= (track.unlockStars || 0);
}
