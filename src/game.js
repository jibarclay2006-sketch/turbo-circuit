import {
  CAR_COLORS,
  EVENT_MODES,
  TRACKS,
  TAU,
  buildTrack,
  calculateEventStars,
  careerRank,
  careerStars,
  clamp,
  eventLaps,
  formatTime,
  isTrackUnlocked,
  lerp,
  lerpAngle,
  mod,
  nearestSample,
  normalizeAngle,
  ordinal,
  seededRandom,
  timeTrialTargets,
  trackStars,
  wrappedDelta,
} from "./core.js";

const AI_NAMES = ["NOVA", "VEX", "ROOK", "BLAZE", "ECHO", "MICA", "PIXEL"];
const AI_COLORS = ["#00d9ff", "#ffd447", "#a8ff60", "#b770ff", "#ff8b3d", "#f4f6ff", "#3f72ff"];
const DIFFICULTIES = {
  rookie: { speed: 0.82, skill: 0.72, aggression: 0.55 },
  pro: { speed: 0.94, skill: 0.9, aggression: 0.78 },
  legend: { speed: 1.025, skill: 1.08, aggression: 1 },
};
const RACE_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "Space",
  "ShiftLeft",
  "ShiftRight",
]);

class AudioSystem {
  constructor() {
    this.context = null;
    this.master = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.engineOscillators = [];
    this.skidGain = null;
    this.boostGain = null;
    this.muted = localStorage.getItem("turbo-circuit-muted") === "true";
    this.collisionCooldown = 0;
    document.body.classList.toggle("muted", this.muted);
  }

  async init() {
    if (this.context) {
      if (this.context.state === "suspended") await this.context.resume();
      return;
    }

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    this.context = new AudioContextClass();
    this.master = this.context.createGain();
    this.master.gain.value = this.muted ? 0 : 0.72;

    const compressor = this.context.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 16;
    compressor.ratio.value = 5;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.18;
    this.master.connect(compressor).connect(this.context.destination);

    this.engineFilter = this.context.createBiquadFilter();
    this.engineFilter.type = "lowpass";
    this.engineFilter.frequency.value = 700;
    this.engineFilter.Q.value = 1.6;
    this.engineGain = this.context.createGain();
    this.engineGain.gain.value = 0.0001;
    this.engineFilter.connect(this.engineGain).connect(this.master);

    const engineOne = this.context.createOscillator();
    engineOne.type = "sawtooth";
    const engineOneGain = this.context.createGain();
    engineOneGain.gain.value = 0.08;
    engineOne.connect(engineOneGain).connect(this.engineFilter);

    const engineTwo = this.context.createOscillator();
    engineTwo.type = "square";
    const engineTwoGain = this.context.createGain();
    engineTwoGain.gain.value = 0.025;
    engineTwo.connect(engineTwoGain).connect(this.engineFilter);
    engineOne.start();
    engineTwo.start();
    this.engineOscillators = [engineOne, engineTwo];

    const noiseBuffer = this.createNoiseBuffer(2);
    const skidSource = this.context.createBufferSource();
    const skidFilter = this.context.createBiquadFilter();
    this.skidGain = this.context.createGain();
    skidSource.buffer = noiseBuffer;
    skidSource.loop = true;
    skidFilter.type = "bandpass";
    skidFilter.frequency.value = 1250;
    skidFilter.Q.value = 0.75;
    this.skidGain.gain.value = 0.0001;
    skidSource.connect(skidFilter).connect(this.skidGain).connect(this.master);
    skidSource.start();

    const boostSource = this.context.createBufferSource();
    const boostFilter = this.context.createBiquadFilter();
    this.boostGain = this.context.createGain();
    boostSource.buffer = noiseBuffer;
    boostSource.loop = true;
    boostFilter.type = "highpass";
    boostFilter.frequency.value = 250;
    this.boostGain.gain.value = 0.0001;
    boostSource.connect(boostFilter).connect(this.boostGain).connect(this.master);
    boostSource.start();

    if (this.context.state === "suspended") await this.context.resume();
  }

  createNoiseBuffer(seconds = 1) {
    const length = Math.max(1, Math.floor(this.context.sampleRate * seconds));
    const buffer = this.context.createBuffer(1, length, this.context.sampleRate);
    const data = buffer.getChannelData(0);
    let previous = 0;
    for (let index = 0; index < length; index += 1) {
      const white = Math.random() * 2 - 1;
      previous = previous * 0.78 + white * 0.22;
      data[index] = previous;
    }
    return buffer;
  }

  update({ speed = 0, throttle = 0, slip = 0, boosting = false, active = false }, dt = 0) {
    this.collisionCooldown = Math.max(0, this.collisionCooldown - dt);
    if (!this.context) return;
    const now = this.context.currentTime;
    const rpm = 48 + speed * 0.52 + throttle * 26;
    this.engineOscillators[0].frequency.setTargetAtTime(rpm, now, 0.035);
    this.engineOscillators[1].frequency.setTargetAtTime(rpm * 0.5, now, 0.04);
    this.engineFilter.frequency.setTargetAtTime(520 + speed * 3.4 + throttle * 350, now, 0.05);
    this.engineGain.gain.setTargetAtTime(active ? 0.24 + throttle * 0.13 : 0.0001, now, 0.07);
    this.skidGain.gain.setTargetAtTime(active ? clamp(slip * 0.4, 0.0001, 0.18) : 0.0001, now, 0.04);
    this.boostGain.gain.setTargetAtTime(active && boosting ? 0.13 : 0.0001, now, 0.03);
  }

  tone(frequency, duration = 0.12, type = "sine", volume = 0.12, offset = 0) {
    if (!this.context || this.muted) return;
    const start = this.context.currentTime + offset;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.03);
  }

  noise(duration = 0.12, volume = 0.12, cutoff = 900) {
    if (!this.context || this.muted) return;
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    source.buffer = this.createNoiseBuffer(duration + 0.05);
    filter.type = "lowpass";
    filter.frequency.value = cutoff;
    gain.gain.setValueAtTime(volume, this.context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, this.context.currentTime + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start();
  }

  countdown(value) {
    this.tone(value === 0 ? 880 : 420, value === 0 ? 0.42 : 0.14, "square", value === 0 ? 0.18 : 0.1);
    if (value === 0) this.tone(1320, 0.32, "sine", 0.1, 0.04);
  }

  ui() {
    this.tone(620, 0.06, "sine", 0.045);
  }

  collision(intensity) {
    if (this.collisionCooldown > 0) return;
    this.collisionCooldown = 0.12;
    this.noise(0.09 + intensity * 0.08, 0.06 + intensity * 0.12, 500 + intensity * 900);
    this.tone(80 + intensity * 30, 0.1, "square", 0.05);
  }

  pickup() {
    this.tone(660, 0.12, "sine", 0.08);
    this.tone(990, 0.18, "sine", 0.07, 0.07);
  }

  lap() {
    [523, 659, 784].forEach((frequency, index) => this.tone(frequency, 0.18, "triangle", 0.08, index * 0.075));
  }

  finish(position) {
    const notes = position <= 3 ? [392, 523, 659, 784] : [392, 466, 523];
    notes.forEach((frequency, index) => this.tone(frequency, 0.3, "triangle", 0.1, index * 0.1));
  }

  toggleMute(force) {
    this.muted = typeof force === "boolean" ? force : !this.muted;
    localStorage.setItem("turbo-circuit-muted", String(this.muted));
    document.body.classList.toggle("muted", this.muted);
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(this.muted ? 0.0001 : 0.72, this.context.currentTime, 0.04);
    }
    return this.muted;
  }
}

class HapticSystem {
  constructor() {
    this.lastPulse = 0;
  }

  pulse(kind = "tap", intensity = 1) {
    const now = performance.now();
    const minimumGap = kind === "steer" ? 45 : 22;
    if (now - this.lastPulse < minimumGap) return;
    this.lastPulse = now;
    const strength = clamp(intensity, 0.1, 1);
    const durations = { tap: 8, steer: 6, boost: 18, drift: 12, pickup: 24, impact: 38, finish: 55 };
    try {
      navigator.vibrate?.(Math.round((durations[kind] || durations.tap) * strength));
    } catch { /* Unsupported vibration APIs fail silently. */ }

    try {
      const gamepad = [...(navigator.getGamepads?.() || [])].find(Boolean);
      const actuator = gamepad?.vibrationActuator;
      if (actuator?.playEffect) {
        actuator.playEffect("dual-rumble", {
          duration: Math.round((durations[kind] || 12) * 3),
          startDelay: 0,
          strongMagnitude: kind === "impact" ? strength : strength * 0.35,
          weakMagnitude: strength * 0.65,
        }).catch?.(() => {});
      }
    } catch { /* Gamepad haptics are optional. */ }
  }
}

class InputSystem {
  constructor(touchRoot, haptics) {
    this.keys = new Set();
    this.touch = { left: false, right: false, throttle: false, brake: false, drift: false, boost: false };

    window.addEventListener("keydown", (event) => {
      if (RACE_KEYS.has(event.code)) event.preventDefault();
      this.keys.add(event.code);
    });
    window.addEventListener("keyup", (event) => this.keys.delete(event.code));
    window.addEventListener("blur", () => this.clear());

    touchRoot.querySelectorAll("[data-control]").forEach((input) => {
      const control = input.dataset.control;
      const visual = input.closest(".touch-control") || input;
      const release = (event) => {
        this.touch[control] = false;
        visual.classList.remove("pressed");
      };
      input.addEventListener("pointerdown", (event) => {
        // Do not cancel this direct interaction: Safari can haptically actuate the
        // transparent native switch while the game reads the same held pointer.
        input.setPointerCapture(event.pointerId);
        this.touch[control] = true;
        visual.classList.add("pressed");
        haptics.pulse(control === "boost" ? "boost" : control === "drift" ? "drift" : control === "left" || control === "right" ? "steer" : "tap", 0.7);
      });
      input.addEventListener("pointerup", release);
      input.addEventListener("pointercancel", release);
      input.addEventListener("lostpointercapture", release);
    });
    touchRoot.addEventListener("dblclick", (event) => event.preventDefault(), { passive: false });
  }

  clear() {
    this.keys.clear();
    Object.keys(this.touch).forEach((key) => {
      this.touch[key] = false;
    });
    document.querySelectorAll(".touch-controls .pressed").forEach((button) => button.classList.remove("pressed"));
    document.querySelectorAll(".haptic-switch").forEach((input) => { input.checked = false; });
  }

  read() {
    let gamepad = null;
    try {
      gamepad = navigator.getGamepads?.().find(Boolean) || null;
    } catch {
      gamepad = null;
    }
    const axis = Math.abs(gamepad?.axes?.[0] || 0) > 0.13 ? gamepad.axes[0] : 0;
    const left = this.keys.has("KeyA") || this.keys.has("ArrowLeft") || this.touch.left;
    const right = this.keys.has("KeyD") || this.keys.has("ArrowRight") || this.touch.right;
    const keyboardSteer = (right ? 1 : 0) - (left ? 1 : 0);
    return {
      steer: clamp(Math.abs(axis) > Math.abs(keyboardSteer) ? axis : keyboardSteer, -1, 1),
      throttle: Math.max(
        this.keys.has("KeyW") || this.keys.has("ArrowUp") || this.touch.throttle ? 1 : 0,
        gamepad?.buttons?.[7]?.value || gamepad?.buttons?.[0]?.value || 0,
      ),
      brake: Math.max(
        this.keys.has("KeyS") || this.keys.has("ArrowDown") || this.touch.brake ? 1 : 0,
        gamepad?.buttons?.[6]?.value || 0,
      ),
      drift: this.keys.has("Space") || this.touch.drift || Boolean(gamepad?.buttons?.[1]?.pressed),
      boost:
        this.keys.has("ShiftLeft") ||
        this.keys.has("ShiftRight") ||
        this.touch.boost ||
        Boolean(gamepad?.buttons?.[2]?.pressed || gamepad?.buttons?.[4]?.pressed),
    };
  }
}

class RaceGame {
  constructor() {
    this.canvas = document.querySelector("#gameCanvas");
    this.ctx = this.canvas.getContext("2d", { alpha: false });
    this.minimap = document.querySelector("#minimap");
    this.minimapCtx = this.minimap.getContext("2d");
    this.shell = document.querySelector("#gameShell");
    this.ui = this.collectUi();
    this.audio = new AudioSystem();
    this.haptics = new HapticSystem();
    this.input = new InputSystem(this.ui.touchControls, this.haptics);

    this.state = "menu";
    this.selectedTrackId = localStorage.getItem("turbo-circuit-track") || "sunset";
    this.selectedDifficulty = localStorage.getItem("turbo-circuit-difficulty") || "pro";
    this.selectedColor = localStorage.getItem("turbo-circuit-color") || CAR_COLORS[0];
    this.selectedMode = localStorage.getItem("turbo-circuit-mode") || "race";
    this.records = this.loadRecords();
    this.career = this.loadCareer();
    this.track = null;
    this.trackPath = null;
    this.scenery = [];
    this.boostPads = [];
    this.cars = [];
    this.player = null;
    this.particles = [];
    this.skidMarks = [];
    this.camera = { x: 0, y: 0, zoom: 0.65, shake: 0 };
    this.viewWidth = 1280;
    this.viewHeight = 720;
    this.dpr = 1;
    this.lastFrame = performance.now();
    this.previewClock = 0;
    this.raceTime = 0;
    this.countdownTime = 0;
    this.countdownValue = null;
    this.messageTimer = 0;
    this.finishTimer = 0;
    this.totalDriftScore = 0;
    this.currentDriftScore = 0;
    this.driftGrace = 0;
    this.resultShown = false;
    this.raceToken = 0;
    this.raceLaps = 2;
    this.lastEventStars = 0;
    this.newStarsEarned = 0;
    this.debugAutopilot = false;

    this.renderTrackPicker();
    this.bindUi();
    this.applySavedSelections();
    this.setTrack(this.selectedTrackId);
    this.resize();
    window.addEventListener("resize", () => this.resize());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.state === "racing") this.pause();
    });
    requestAnimationFrame((time) => this.loop(time));
  }

  collectUi() {
    const ids = [
      "menuScreen",
      "hud",
      "countdown",
      "raceMessage",
      "pauseScreen",
      "resultsScreen",
      "touchControls",
      "positionValue",
      "fieldValue",
      "lapValue",
      "timeValue",
      "lapTimeValue",
      "speedValue",
      "speedRing",
      "nitroBar",
      "nitroPercent",
      "driftMeter",
      "driftValue",
      "bestTimeLabel",
      "careerRank",
      "careerProgressLabel",
      "careerProgressBar",
      "careerStars",
      "careerStarMax",
      "trackCup",
      "trackSubtitle",
      "trackStats",
      "trackStars",
      "modeObjective",
      "positionLabel",
      "eventBadge",
      "resultEyebrow",
      "resultTitle",
      "resultSummary",
      "resultPosition",
      "resultTime",
      "resultBestLap",
      "resultDrift",
      "resultStars",
      "resultRewardText",
      "resultPositionLabel",
      "standingsWrap",
      "standings",
      "nextTrackButton",
    ];
    return Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
  }

  renderTrackPicker() {
    const picker = document.querySelector("#trackPicker");
    const totalStars = careerStars(this.records);
    const cards = TRACKS.map((track) => {
      const unlocked = isTrackUnlocked(track, totalStars);
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.track = track.id;
      button.className = `track-card${track.id === this.selectedTrackId ? " selected" : ""}${unlocked ? "" : " locked"}`;
      button.setAttribute("role", "radio");
      button.setAttribute("aria-checked", String(track.id === this.selectedTrackId));
      button.setAttribute("aria-label", unlocked ? `${track.name}, level ${track.level}` : `${track.name}, locked until ${track.unlockStars} stars`);
      button.disabled = !unlocked;
      button.style.setProperty("--track-a", track.art[0]);
      button.style.setProperty("--track-b", track.art[1]);
      button.style.setProperty("--track-c", track.art[2]);

      const art = document.createElement("span");
      art.className = "track-art";
      art.append(document.createElement("i"));
      const level = document.createElement("span");
      level.className = "track-level";
      level.textContent = `LVL ${String(track.level).padStart(2, "0")}`;
      art.append(level);
      if (!unlocked) {
        const lock = document.createElement("span");
        lock.className = "track-lock";
        lock.textContent = `★ ${track.unlockStars}`;
        art.append(lock);
      }

      const info = document.createElement("span");
      info.className = "track-info";
      const name = document.createElement("b");
      name.textContent = track.name;
      const details = document.createElement("small");
      details.textContent = `${track.cup.replace(" CUP", "")} · ${track.laps} LAPS`;
      info.append(name, details);

      const difficulty = document.createElement("span");
      difficulty.className = "track-difficulty";
      difficulty.setAttribute("aria-label", `Difficulty ${track.difficulty} out of five`);
      for (let index = 1; index <= 5; index += 1) {
        const bar = document.createElement("i");
        bar.classList.toggle("active", index <= track.difficulty);
        difficulty.append(bar);
      }
      const stars = document.createElement("span");
      stars.className = "card-stars";
      stars.textContent = `★ ${trackStars(this.records[track.id])}/9`;
      difficulty.append(stars);

      button.append(art, info, difficulty);
      button.addEventListener("click", () => {
        this.audio.ui();
        this.selectTrack(track.id);
      });
      return button;
    });
    picker.replaceChildren(...cards);
    this.updateCareerUi();
  }

  updateCareerUi() {
    const stars = careerStars(this.records);
    const rank = careerRank(stars);
    const maximum = TRACKS.length * EVENT_MODES.length * 3;
    this.ui.careerRank.textContent = rank.name;
    this.ui.careerStars.textContent = String(stars);
    this.ui.careerStarMax.textContent = `/ ${maximum}`;
    if (rank.next) {
      this.ui.careerProgressLabel.textContent = `${stars} / ${rank.next.stars} TO ${rank.next.name}`;
      const progress = (stars - rank.stars) / Math.max(1, rank.next.stars - rank.stars);
      this.ui.careerProgressBar.style.width = `${clamp(progress, 0, 1) * 100}%`;
    } else {
      this.ui.careerProgressLabel.textContent = `${stars} / ${maximum} CAREER STARS`;
      this.ui.careerProgressBar.style.width = `${clamp(stars / maximum, 0, 1) * 100}%`;
    }
  }

  bindUi() {
    document.addEventListener("dblclick", (event) => {
      if (event.target.closest("button, .touch-control")) event.preventDefault();
    }, { passive: false });

    document.querySelectorAll("#difficultyPicker button").forEach((button) => {
      button.addEventListener("click", () => {
        this.audio.ui();
        this.selectedDifficulty = button.dataset.difficulty;
        localStorage.setItem("turbo-circuit-difficulty", this.selectedDifficulty);
        this.setRadioSelection("#difficultyPicker button", button);
      });
    });

    document.querySelectorAll("#modePicker button").forEach((button) => {
      button.addEventListener("click", () => {
        this.audio.ui();
        this.selectMode(button.dataset.mode);
      });
    });

    document.querySelectorAll("#paintPicker button").forEach((button) => {
      button.addEventListener("click", () => {
        this.audio.ui();
        this.selectedColor = button.dataset.color;
        localStorage.setItem("turbo-circuit-color", this.selectedColor);
        this.setRadioSelection("#paintPicker button", button);
      });
    });

    document.querySelector("#startButton").addEventListener("click", () => this.startRace());
    document.querySelector("#pauseButton").addEventListener("click", () => this.pause());
    document.querySelector("#resumeButton").addEventListener("click", () => this.resume());
    document.querySelector("#restartButton").addEventListener("click", () => this.startRace());
    document.querySelector("#raceAgainButton").addEventListener("click", () => this.startRace());
    document.querySelector("#menuButton").addEventListener("click", () => this.goToMenu());
    document.querySelector("#resultsMenuButton").addEventListener("click", () => this.goToMenu());
    document.querySelector("#brandButton").addEventListener("click", () => {
      if (this.state === "menu") return;
      this.goToMenu();
    });
    this.ui.nextTrackButton.addEventListener("click", () => {
      const nextTrack = TRACKS.find((track) => track.id === this.ui.nextTrackButton.dataset.nextTrack);
      if (nextTrack && isTrackUnlocked(nextTrack, careerStars(this.records))) {
        this.selectTrack(nextTrack.id);
        this.startRace();
      } else {
        this.goToMenu();
      }
    });

    document.querySelector("#muteButton").addEventListener("click", () => this.audio.toggleMute());
    document.querySelector("#fullscreenButton").addEventListener("click", async () => {
      try {
        if (!document.fullscreenElement) await this.shell.requestFullscreen();
        else await document.exitFullscreen();
      } catch {
        this.showMessage("Fullscreen unavailable", 1.4);
      }
    });

    window.addEventListener("keydown", (event) => {
      if (event.repeat) return;
      if (event.code === "KeyP" || event.code === "Escape") {
        if (this.state === "racing" || this.state === "countdown") this.pause();
        else if (this.state === "paused") this.resume();
      }
      if (event.code === "KeyM") this.audio.toggleMute();
      if (event.code === "Enter" && this.state === "menu") this.startRace();
      if (event.code === "KeyR" && this.state === "racing" && this.player) this.resetCar(this.player);
      else if (event.code === "KeyR" && (this.state === "paused" || this.state === "results")) this.startRace();
    });
  }

  applySavedSelections() {
    const totalStars = careerStars(this.records);
    const savedTrack = TRACKS.find((track) => track.id === this.selectedTrackId && isTrackUnlocked(track, totalStars));
    this.selectedTrackId = (savedTrack || TRACKS.find((track) => isTrackUnlocked(track, totalStars)) || TRACKS[0]).id;
    const trackButton = document.querySelector(`.track-card[data-track="${this.selectedTrackId}"]`) || document.querySelector(".track-card:not(.locked)");
    this.selectedTrackId = trackButton.dataset.track;
    this.setRadioSelection(".track-card", trackButton);
    this.scrollTrackPickerTo(this.selectedTrackId, "auto");

    const difficultyButton =
      document.querySelector(`#difficultyPicker [data-difficulty="${this.selectedDifficulty}"]`) ||
      document.querySelector("#difficultyPicker [data-difficulty=pro]");
    this.selectedDifficulty = difficultyButton.dataset.difficulty;
    this.setRadioSelection("#difficultyPicker button", difficultyButton);

    const paintButton =
      [...document.querySelectorAll("#paintPicker button")].find(
        (button) => button.dataset.color.toLowerCase() === this.selectedColor.toLowerCase(),
      ) || document.querySelector("#paintPicker button");
    this.selectedColor = paintButton.dataset.color;
    this.setRadioSelection("#paintPicker button", paintButton);

    const modeButton =
      document.querySelector(`#modePicker [data-mode="${this.selectedMode}"]`) ||
      document.querySelector("#modePicker [data-mode=race]");
    this.selectedMode = modeButton.dataset.mode;
    this.setRadioSelection("#modePicker button", modeButton);
  }

  setRadioSelection(selector, selected) {
    document.querySelectorAll(selector).forEach((button) => {
      const active = button === selected;
      button.classList.toggle("selected", active);
      button.setAttribute("aria-checked", String(active));
    });
  }

  scrollTrackPickerTo(trackId, behavior = "smooth") {
    requestAnimationFrame(() => {
      const picker = document.querySelector("#trackPicker");
      const card = picker?.querySelector(`[data-track="${trackId}"]`);
      if (!picker || !card) return;
      const left = Math.max(0, card.offsetLeft - (picker.clientWidth - card.clientWidth) / 2);
      picker.scrollTo({ left, behavior });
    });
  }

  loadRecords() {
    try {
      return JSON.parse(localStorage.getItem("turbo-circuit-records")) || {};
    } catch {
      return {};
    }
  }

  saveRecords() {
    localStorage.setItem("turbo-circuit-records", JSON.stringify(this.records));
  }

  loadCareer() {
    try {
      return {
        events: 0,
        wins: 0,
        podiums: 0,
        totalDrift: 0,
        ...(JSON.parse(localStorage.getItem("turbo-circuit-career")) || {}),
      };
    } catch {
      return { events: 0, wins: 0, podiums: 0, totalDrift: 0 };
    }
  }

  saveCareer() {
    localStorage.setItem("turbo-circuit-career", JSON.stringify(this.career));
  }

  selectTrack(trackId) {
    const config = TRACKS.find((track) => track.id === trackId);
    if (!config || !isTrackUnlocked(config, careerStars(this.records))) return;
    this.selectedTrackId = trackId;
    localStorage.setItem("turbo-circuit-track", trackId);
    const button = document.querySelector(`.track-card[data-track="${trackId}"]`);
    this.setRadioSelection(".track-card", button);
    this.scrollTrackPickerTo(trackId);
    this.setTrack(trackId);
  }

  selectMode(modeId) {
    const mode = EVENT_MODES.find((candidate) => candidate.id === modeId) || EVENT_MODES[0];
    this.selectedMode = mode.id;
    localStorage.setItem("turbo-circuit-mode", this.selectedMode);
    const button = document.querySelector(`#modePicker [data-mode="${this.selectedMode}"]`);
    this.setRadioSelection("#modePicker button", button);
    this.updateSelectedTrackUi();
  }

  setTrack(trackId) {
    const config = TRACKS.find((candidate) => candidate.id === trackId) || TRACKS[0];
    this.track = buildTrack(config);
    this.trackPath = new Path2D();
    this.track.samples.forEach((sample, index) => {
      if (index === 0) this.trackPath.moveTo(sample.x, sample.y);
      else this.trackPath.lineTo(sample.x, sample.y);
    });
    this.trackPath.closePath();
    this.createScenery();
    this.boostPads = this.track.boostPads.map((fraction, index) => ({
      index,
      sampleIndex: Math.floor(fraction * this.track.samples.length),
      pulse: index * 0.7,
    }));
    this.raceLaps = eventLaps(this.track, this.selectedMode);
    this.updateSelectedTrackUi();
    this.camera.x = 0;
    this.camera.y = 0;
    this.cars = [];
    this.player = null;
  }

  updateSelectedTrackUi() {
    if (!this.track) return;
    const record = this.records[this.track.id] || {};
    const mode = EVENT_MODES.find((candidate) => candidate.id === this.selectedMode) || EVENT_MODES[0];
    const best = this.selectedMode === "time-trial"
      ? record.timeTrialBest
      : this.selectedMode === "endurance"
        ? record.enduranceBest
        : record.bestRace;
    this.ui.bestTimeLabel.textContent = best ? `BEST ${formatTime(best)}` : "BEST —:—.---";
    this.ui.trackCup.textContent = `${this.track.cup} // LEVEL ${String(this.track.level).padStart(2, "0")}`;
    this.ui.trackSubtitle.textContent = this.track.subtitle;
    this.ui.trackStats.textContent = `${this.track.difficulty >= 4 ? "EXTREME" : this.track.difficulty >= 3 ? "TECHNICAL" : "LONG COURSE"} · ${eventLaps(this.track, this.selectedMode)} ${eventLaps(this.track, this.selectedMode) === 1 ? "LAP" : "LAPS"} · ${(this.track.totalLength / 1000).toFixed(1)} KM`;
    const earned = trackStars(record);
    this.ui.trackStars.textContent = `${"★".repeat(earned)}${"☆".repeat(9 - earned)}`;
    this.ui.trackStars.setAttribute("aria-label", `${earned} of 9 stars earned on ${this.track.name}`);
    const targets = timeTrialTargets(this.track);
    if (this.selectedMode === "time-trial") {
      this.ui.modeObjective.textContent = `Finish ★ · ${formatTime(targets.silver)} ★★ · ${formatTime(targets.gold)} ★★★`;
    } else if (this.selectedMode === "endurance") {
      this.ui.modeObjective.textContent = `Finish ★ · Podium ★★ · Win ★★★ — ${this.track.laps + 1} laps, elite rival pace`;
    } else {
      this.ui.modeObjective.textContent = "Finish ★ · Podium ★★ · Win ★★★";
    }
    const startLabel = document.querySelector("#startButton span");
    startLabel.textContent = `START ${mode.name.toUpperCase()}`;
    document.querySelector("#difficultyPicker").classList.toggle("disabled", this.selectedMode === "time-trial");
    document.querySelectorAll("#difficultyPicker button").forEach((button) => { button.disabled = this.selectedMode === "time-trial"; });
    document.documentElement.style.setProperty("--accent", this.track.theme.glow);
  }

  createScenery() {
    const random = seededRandom(this.track.seed);
    const scenery = [];
    for (let index = 0; index < this.track.samples.length; index += 7) {
      const sample = this.track.samples[index];
      for (const side of [-1, 1]) {
        if (random() < 0.27) continue;
        const offset = this.track.roadWidth * 0.5 + 62 + random() * 145;
        const item = {
          x: sample.x + sample.normalX * side * offset,
          y: sample.y + sample.normalY * side * offset,
          size: 13 + random() * 25,
          rotation: random() * TAU,
          variant: Math.floor(random() * 4),
          type: this.track.theme.scenery,
        };
        const globalNearest = nearestSample(this.track, item);
        if (globalNearest.distance > this.track.roadWidth * 0.5 + 42) scenery.push(item);
      }
    }
    const sceneryLimit = Math.min(320, 180 + this.track.difficulty * 26);
    this.scenery = scenery.slice(0, sceneryLimit);
  }

  async startRace() {
    await this.audio.init();
    this.raceToken += 1;
    this.setTrack(this.selectedTrackId);
    this.raceLaps = eventLaps(this.track, this.selectedMode);
    this.createCars();
    this.particles = [];
    this.skidMarks = [];
    this.input.clear();
    this.raceTime = 0;
    this.countdownTime = 3.35;
    this.countdownValue = null;
    this.messageTimer = 0;
    this.finishTimer = 0;
    this.totalDriftScore = 0;
    this.currentDriftScore = 0;
    this.driftGrace = 0;
    this.resultShown = false;
    this.state = "countdown";
    this.shell.classList.remove("menu-active");
    this.shell.classList.toggle("time-trial", this.selectedMode === "time-trial");
    this.shell.classList.toggle("endurance", this.selectedMode === "endurance");
    const mode = EVENT_MODES.find((candidate) => candidate.id === this.selectedMode) || EVENT_MODES[0];
    this.ui.eventBadge.textContent = mode.name.toUpperCase();
    this.ui.positionLabel.textContent = this.selectedMode === "time-trial" ? "TARGET" : "POSITION";
    this.ui.menuScreen.hidden = true;
    this.ui.pauseScreen.hidden = true;
    this.ui.resultsScreen.hidden = true;
    this.ui.hud.hidden = false;
    this.ui.touchControls.hidden = false;
    this.ui.touchControls.classList.add("racing");
    this.ui.countdown.hidden = false;
    this.updateHud();
  }

  createCars() {
    const difficulty = DIFFICULTIES[this.selectedDifficulty];
    const count = this.track.samples.length;
    const carCount = this.selectedMode === "time-trial" ? 1 : 8;
    const enduranceBoost = this.selectedMode === "endurance" ? 1.045 : 1;
    this.cars = [];

    for (let index = 0; index < carCount; index += 1) {
      const gridOffset = index * 9;
      const sampleIndex = mod(-gridOffset, count);
      const sample = this.track.samples[sampleIndex];
      const lane = index === 0 ? 0 : (index % 2 === 0 ? 1 : -1) * 31;
      const isPlayer = index === 0;
      const randomFactor = 0.965 + ((index * 37) % 10) / 100;
      const car = {
        id: index,
        name: isPlayer ? "YOU" : AI_NAMES[index - 1],
        color: isPlayer ? this.selectedColor : AI_COLORS[index - 1],
        isPlayer,
        x: sample.x + sample.normalX * lane,
        y: sample.y + sample.normalY * lane,
        previousX: sample.x,
        previousY: sample.y,
        vx: 0,
        vy: 0,
        angle: sample.angle,
        steerVisual: 0,
        trackIndex: sampleIndex,
        totalProgress: -gridOffset,
        completedLaps: 0,
        lapStartTime: 0,
        lapTimes: [],
        nitro: isPlayer ? (this.selectedMode === "time-trial" ? 60 : 100) : 45 + index * 5,
        boosting: false,
        onRoad: true,
        slip: 0,
        finishTime: null,
        finished: false,
        padCooldowns: this.boostPads.map(() => 0),
        laneTarget: lane * 0.35 + Math.sin(index * 2.4) * 12,
        aiSpeed: isPlayer ? 1 : difficulty.speed * randomFactor * enduranceBoost,
        aiSkill: isPlayer ? 1 : difficulty.skill * (0.94 + index * 0.008) * (this.selectedMode === "endurance" ? 1.04 : 1),
        aggression: isPlayer ? 0 : difficulty.aggression * (0.8 + ((index * 13) % 20) / 100),
        stuckTime: 0,
        skidTimer: 0,
        particleTimer: 0,
        impactFlash: 0,
        wallHits: 0,
        offRoadTime: 0,
        resetCount: 0,
      };
      this.cars.push(car);
    }
    this.player = this.cars[0];
    this.camera.x = this.player.x;
    this.camera.y = this.player.y;
    this.camera.zoom = 0.83;
  }

  pause() {
    if (this.state !== "racing" && this.state !== "countdown") return;
    this.stateBeforePause = this.state;
    this.state = "paused";
    this.ui.pauseScreen.hidden = false;
    this.input.clear();
    this.audio.update({ active: false });
  }

  resume() {
    if (this.state !== "paused") return;
    this.state = this.stateBeforePause || "racing";
    this.ui.pauseScreen.hidden = true;
    this.lastFrame = performance.now();
    this.audio.ui();
  }

  goToMenu() {
    this.raceToken += 1;
    this.state = "menu";
    this.shell.classList.add("menu-active");
    this.ui.menuScreen.hidden = false;
    this.ui.pauseScreen.hidden = true;
    this.ui.resultsScreen.hidden = true;
    this.ui.hud.hidden = true;
    this.ui.countdown.hidden = true;
    this.ui.raceMessage.hidden = true;
    this.ui.touchControls.hidden = true;
    this.ui.touchControls.classList.remove("racing");
    this.input.clear();
    this.audio.update({ active: false });
    this.renderTrackPicker();
    this.scrollTrackPickerTo(this.selectedTrackId, "auto");
    this.setTrack(this.selectedTrackId);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.viewWidth = Math.max(1, rect.width);
    this.viewHeight = Math.max(1, rect.height);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.viewWidth * this.dpr);
    this.canvas.height = Math.round(this.viewHeight * this.dpr);
  }

  loop(time) {
    const dt = clamp((time - this.lastFrame) / 1000, 0, 0.035);
    this.lastFrame = time;
    this.update(dt);
    this.render();
    requestAnimationFrame((nextTime) => this.loop(nextTime));
  }

  update(dt) {
    this.previewClock += dt;
    if (this.messageTimer > 0) {
      this.messageTimer -= dt;
      if (this.messageTimer <= 0) this.ui.raceMessage.hidden = true;
    }

    this.updateEffects(dt);

    if (this.state === "menu") {
      this.audio.update({ active: false }, dt);
      return;
    }
    if (this.state === "paused" || this.state === "results") {
      this.audio.update({ active: false }, dt);
      return;
    }

    if (this.state === "countdown") {
      this.countdownTime -= dt;
      const value = Math.max(0, Math.ceil(this.countdownTime - 0.35));
      if (value !== this.countdownValue) {
        this.countdownValue = value;
        this.showCountdown(value === 0 ? "GO!" : String(value));
        this.audio.countdown(value);
      }
      if (this.countdownTime <= 0) {
        this.state = "racing";
        this.ui.countdown.hidden = true;
        this.showMessage("LIGHTS OUT — GO!", 1.2);
      }
      this.updateCamera(dt);
      this.audio.update({ speed: 0, throttle: 0.35, active: true }, dt);
      return;
    }

    if (this.state === "racing") {
      this.raceTime += dt;
      const playerControls = this.debugAutopilot ? this.getAiControls(this.player) : this.input.read();
      for (const car of this.cars) {
        const controls = car.isPlayer ? playerControls : this.getAiControls(car);
        this.updateCar(car, controls, dt);
      }
      this.resolveCarCollisions();
      this.updateDrift(dt);
      this.updateCamera(dt);
      this.updateHud();
      this.audio.update(
        {
          speed: Math.hypot(this.player.vx, this.player.vy),
          throttle: playerControls.throttle,
          slip: this.player.slip,
          boosting: this.player.boosting,
          active: true,
        },
        dt,
      );
      return;
    }

    if (this.state === "finish-roll") {
      this.finishTimer -= dt;
      for (const car of this.cars) {
        this.updateCar(car, car.isPlayer ? { steer: 0, throttle: 0.25, brake: 0, drift: false, boost: false } : this.getAiControls(car), dt);
      }
      this.resolveCarCollisions();
      this.updateCamera(dt);
      this.updateHud();
      this.audio.update({ speed: Math.hypot(this.player.vx, this.player.vy), throttle: 0.15, active: true }, dt);
      if (this.finishTimer <= 0) this.showResults();
    }
  }

  showCountdown(text) {
    this.ui.countdown.hidden = false;
    const span = this.ui.countdown.querySelector("span");
    span.textContent = text;
    span.style.animation = "none";
    void span.offsetWidth;
    span.style.animation = "";
  }

  getAiControls(car) {
    if (car.finished) return { steer: 0, throttle: 0.2, brake: 0, drift: false, boost: false };
    const samples = this.track.samples;
    const speed = Math.hypot(car.vx, car.vy);
    const lookahead = Math.floor(10 + speed * 0.045 * car.aiSkill);
    const targetSample = samples[mod(car.trackIndex + lookahead, samples.length)];
    const futureSample = samples[mod(car.trackIndex + lookahead + 18, samples.length)];
    const laneWave = Math.sin(this.raceTime * 0.42 + car.id * 1.7) * 7;
    let targetX = targetSample.x + targetSample.normalX * (car.laneTarget + laneWave);
    let targetY = targetSample.y + targetSample.normalY * (car.laneTarget + laneWave);

    for (const other of this.cars) {
      if (other === car) continue;
      const dx = other.x - car.x;
      const dy = other.y - car.y;
      const forward = dx * Math.cos(car.angle) + dy * Math.sin(car.angle);
      const side = -dx * Math.sin(car.angle) + dy * Math.cos(car.angle);
      if (forward > 0 && forward < 105 && Math.abs(side) < 34) {
        const dodge = side >= 0 ? -1 : 1;
        targetX += targetSample.normalX * dodge * 30 * car.aggression;
        targetY += targetSample.normalY * dodge * 30 * car.aggression;
      }
    }

    const desiredAngle = Math.atan2(targetY - car.y, targetX - car.x);
    const angleError = normalizeAngle(desiredAngle - car.angle);
    const futureTurn = Math.abs(normalizeAngle(futureSample.angle - targetSample.angle));
    let upcomingCurvature = 0;
    for (let offset = 0; offset <= 28; offset += 4) {
      upcomingCurvature += samples[mod(car.trackIndex + lookahead + offset, samples.length)].curvature;
    }
    const baseMax = 472 * car.aiSpeed;
    const cornerSeverity = futureTurn + upcomingCurvature * 0.92;
    const cornerTarget = baseMax * clamp(1 - cornerSeverity * (0.58 / car.aiSkill), 0.34, 1);
    const offRoadRecovery = !car.onRoad ? 0.68 : 1;
    const targetSpeed = cornerTarget * offRoadRecovery;
    const boost = futureTurn < 0.12 && speed > 210 && speed < targetSpeed && car.nitro > 16 && Math.sin(this.raceTime + car.id) > 0.2;
    return {
      steer: clamp(angleError * (1.75 + car.aiSkill * 0.7), -1, 1),
      throttle: speed < targetSpeed ? 1 : 0.18,
      brake: speed > targetSpeed + 32 ? clamp((speed - targetSpeed) / 100, 0, 0.85) : 0,
      drift: cornerSeverity > 0.58 && speed > 235 && car.aiSkill > 0.82,
      boost,
    };
  }

  updateCar(car, controls, dt) {
    if (car.finished && !car.isPlayer) controls = { ...controls, throttle: 0.18, boost: false };
    car.previousX = car.x;
    car.previousY = car.y;
    car.impactFlash = Math.max(0, car.impactFlash - dt * 5);
    car.padCooldowns = car.padCooldowns.map((cooldown) => Math.max(0, cooldown - dt));

    const speedBefore = Math.hypot(car.vx, car.vy);
    const forwardX = Math.cos(car.angle);
    const forwardY = Math.sin(car.angle);
    const rightX = -forwardY;
    const rightY = forwardX;
    const forwardSpeed = car.vx * forwardX + car.vy * forwardY;
    const lateralSpeed = car.vx * rightX + car.vy * rightY;
    const speedRatio = clamp(Math.abs(forwardSpeed) / 180, 0, 1.35);
    const reverseDirection = forwardSpeed < -8 ? -1 : 1;
    const steerRate = (0.58 + speedRatio * 1.55) * (controls.drift ? 1.16 : 1);
    car.angle += controls.steer * steerRate * reverseDirection * dt;
    car.steerVisual = lerp(car.steerVisual, controls.steer, clamp(dt * 11, 0, 1));

    const newForwardX = Math.cos(car.angle);
    const newForwardY = Math.sin(car.angle);
    const newRightX = -newForwardY;
    const newRightY = newForwardX;
    let acceleration = controls.throttle * 285;
    if (!car.onRoad) acceleration *= 0.62;

    car.boosting = controls.boost && controls.throttle > 0.1 && car.nitro > 0.2 && speedBefore > 80;
    if (car.boosting) {
      acceleration += 225;
      car.nitro = Math.max(0, car.nitro - 25 * dt);
      car.particleTimer -= dt;
      if (car.particleTimer <= 0) {
        car.particleTimer = 0.018;
        this.spawnBoostParticle(car);
      }
    }

    car.vx += newForwardX * acceleration * dt;
    car.vy += newForwardY * acceleration * dt;

    const currentForward = car.vx * newForwardX + car.vy * newForwardY;
    if (controls.brake > 0) {
      if (currentForward > 22) {
        car.vx -= newForwardX * 430 * controls.brake * dt;
        car.vy -= newForwardY * 430 * controls.brake * dt;
      } else {
        car.vx -= newForwardX * 150 * controls.brake * dt;
        car.vy -= newForwardY * 150 * controls.brake * dt;
      }
    }

    const currentLateral = car.vx * newRightX + car.vy * newRightY;
    const grip = controls.drift ? 1.35 : car.onRoad ? 7.8 : 4.2;
    const lateralCorrection = currentLateral * Math.min(1, grip * dt);
    car.vx -= newRightX * lateralCorrection;
    car.vy -= newRightY * lateralCorrection;

    const drag = car.onRoad ? 0.36 : 2.1;
    const dragFactor = 1 / (1 + drag * dt);
    car.vx *= dragFactor;
    car.vy *= dragFactor;

    const speed = Math.hypot(car.vx, car.vy);
    const maxSpeed = car.boosting ? 625 : car.isPlayer ? 480 : 485 * car.aiSpeed;
    if (speed > maxSpeed) {
      const scale = maxSpeed / speed;
      car.vx *= scale;
      car.vy *= scale;
    }

    car.x += car.vx * dt;
    car.y += car.vy * dt;
    car.slip = clamp(Math.abs(currentLateral) / Math.max(70, speed), 0, 1);

    this.updateTrackContact(car, dt);
    this.checkBoostPads(car);
    this.leaveSkidsAndDust(car, controls, currentLateral, dt);

    const postSpeed = Math.hypot(car.vx, car.vy);
    if (controls.throttle > 0.6 && postSpeed < 18 && this.state === "racing") car.stuckTime += dt;
    else car.stuckTime = Math.max(0, car.stuckTime - dt * 2);
    if (car.stuckTime > 3.2) this.resetCar(car);
  }

  updateTrackContact(car, dt) {
    const previousIndex = car.trackIndex;
    let nearest = nearestSample(this.track, car, previousIndex, 38);
    if (nearest.distance > this.track.roadWidth * 1.8) nearest = nearestSample(this.track, car);
    car.trackIndex = nearest.index;
    const progressDelta = wrappedDelta(previousIndex, nearest.index, this.track.samples.length);
    if (Math.abs(progressDelta) <= 20) car.totalProgress += progressDelta;

    const halfWidth = this.track.roadWidth * 0.5;
    car.onRoad = nearest.distance <= halfWidth;
    if (!car.onRoad) car.offRoadTime += dt;
    if (!car.onRoad && Math.hypot(car.vx, car.vy) > 90 && Math.random() < dt * 16) this.spawnDust(car);

    const wallLimit = halfWidth + 34;
    if (nearest.distance > wallLimit) {
      const dx = car.x - nearest.sample.x;
      const dy = car.y - nearest.sample.y;
      const length = Math.hypot(dx, dy) || 1;
      const normalX = dx / length;
      const normalY = dy / length;
      car.x = nearest.sample.x + normalX * wallLimit;
      car.y = nearest.sample.y + normalY * wallLimit;
      const outwardVelocity = car.vx * normalX + car.vy * normalY;
      if (outwardVelocity > 0) {
        const intensity = clamp(outwardVelocity / 280, 0.12, 1);
        car.vx -= normalX * outwardVelocity * 1.48;
        car.vy -= normalY * outwardVelocity * 1.48;
        car.vx *= 0.72;
        car.vy *= 0.72;
        car.impactFlash = intensity;
        car.wallHits += 1;
        if (car.isPlayer) {
          this.camera.shake = Math.max(this.camera.shake, intensity * 9);
          this.audio.collision(intensity);
          this.haptics.pulse("impact", intensity);
        }
      }
    }

    const completedLaps = Math.max(0, Math.floor(car.totalProgress / this.track.samples.length));
    if (completedLaps > car.completedLaps) {
      const lapTime = this.raceTime - car.lapStartTime;
      car.lapTimes.push(lapTime);
      car.lapStartTime = this.raceTime;
      car.completedLaps = completedLaps;
      if (car.isPlayer && completedLaps < this.raceLaps) {
        this.audio.lap();
        const best = Math.min(...car.lapTimes);
        this.showMessage(`LAP ${completedLaps + 1}  //  ${formatTime(lapTime)}`, 2.1);
        if (lapTime === best && car.lapTimes.length > 1) this.showMessage(`NEW BEST LAP  //  ${formatTime(lapTime)}`, 2.2);
      }
    }

    if (!car.finished && car.totalProgress >= this.raceLaps * this.track.samples.length) {
      car.finished = true;
      car.finishTime = this.raceTime;
      if (car.isPlayer) this.finishRace();
    }
  }

  checkBoostPads(car) {
    this.boostPads.forEach((pad, padIndex) => {
      if (car.padCooldowns[padIndex] > 0) return;
      const sample = this.track.samples[pad.sampleIndex];
      if (Math.hypot(car.x - sample.x, car.y - sample.y) < 56) {
        car.padCooldowns[padIndex] = 2.2;
        car.nitro = Math.min(100, car.nitro + 30);
        if (car.isPlayer) {
          this.audio.pickup();
          this.haptics.pulse("pickup", 0.75);
          this.showMessage("NITRO CHARGED  +30", 1.1);
        }
      }
    });
  }

  leaveSkidsAndDust(car, controls, lateralSpeed, dt) {
    car.skidTimer -= dt;
    const speed = Math.hypot(car.vx, car.vy);
    if ((controls.drift || Math.abs(lateralSpeed) > 80) && speed > 130 && car.onRoad && car.skidTimer <= 0) {
      car.skidTimer = 0.035;
      const rightX = -Math.sin(car.angle);
      const rightY = Math.cos(car.angle);
      for (const side of [-1, 1]) {
        this.skidMarks.push({
          x1: car.previousX - Math.cos(car.angle) * 16 + rightX * side * 8,
          y1: car.previousY - Math.sin(car.angle) * 16 + rightY * side * 8,
          x2: car.x - Math.cos(car.angle) * 16 + rightX * side * 8,
          y2: car.y - Math.sin(car.angle) * 16 + rightY * side * 8,
          life: 12,
        });
      }
      if (this.skidMarks.length > 900) this.skidMarks.splice(0, this.skidMarks.length - 900);
    }
  }

  updateDrift(dt) {
    const speed = Math.hypot(this.player.vx, this.player.vy);
    const drifting = this.player.onRoad && speed > 145 && this.player.slip > 0.12 && this.input.read().drift;
    if (drifting) {
      this.driftGrace = 0.25;
      this.currentDriftScore += speed * this.player.slip * dt * 1.7;
      this.player.nitro = Math.min(100, this.player.nitro + this.player.slip * 9 * dt);
      this.ui.driftMeter.classList.add("active");
      this.ui.driftValue.textContent = `+${Math.floor(this.currentDriftScore)}`;
    } else if (this.driftGrace > 0) {
      this.driftGrace -= dt;
    } else if (this.currentDriftScore > 0) {
      if (this.currentDriftScore >= 40) {
        const banked = Math.floor(this.currentDriftScore);
        this.totalDriftScore += banked;
        this.player.nitro = Math.min(100, this.player.nitro + Math.min(15, banked / 30));
        this.showMessage(`DRIFT BANKED  +${banked}`, 1.1);
      }
      this.currentDriftScore = 0;
      this.ui.driftMeter.classList.remove("active");
    }
  }

  resolveCarCollisions() {
    for (let firstIndex = 0; firstIndex < this.cars.length; firstIndex += 1) {
      for (let secondIndex = firstIndex + 1; secondIndex < this.cars.length; secondIndex += 1) {
        const first = this.cars[firstIndex];
        const second = this.cars[secondIndex];
        const dx = second.x - first.x;
        const dy = second.y - first.y;
        const distance = Math.hypot(dx, dy);
        const minimum = 29;
        if (distance >= minimum) continue;
        const normalX = distance > 0.001 ? dx / distance : 1;
        const normalY = distance > 0.001 ? dy / distance : 0;
        const overlap = minimum - distance;
        first.x -= normalX * overlap * 0.5;
        first.y -= normalY * overlap * 0.5;
        second.x += normalX * overlap * 0.5;
        second.y += normalY * overlap * 0.5;

        const relative = (second.vx - first.vx) * normalX + (second.vy - first.vy) * normalY;
        if (relative < 0) {
          const impulse = -relative * 0.62;
          first.vx -= normalX * impulse;
          first.vy -= normalY * impulse;
          second.vx += normalX * impulse;
          second.vy += normalY * impulse;
          const playerInvolved = first.isPlayer || second.isPlayer;
          if (playerInvolved && impulse > 18) {
            const intensity = clamp(impulse / 180, 0.1, 0.8);
            this.camera.shake = Math.max(this.camera.shake, intensity * 6);
            this.audio.collision(intensity);
            this.haptics.pulse("impact", intensity);
          }
        }
      }
    }
  }

  resetCar(car) {
    const sample = this.track.samples[car.trackIndex];
    car.x = sample.x;
    car.y = sample.y;
    car.angle = sample.angle;
    car.vx = sample.tangentX * 35;
    car.vy = sample.tangentY * 35;
    car.stuckTime = 0;
    car.resetCount += 1;
    if (car.isPlayer) this.showMessage("CAR RESET", 1);
  }

  finishRace() {
    if (this.state !== "racing") return;
    if (this.currentDriftScore >= 40) this.totalDriftScore += Math.floor(this.currentDriftScore);
    this.currentDriftScore = 0;
    this.ui.driftMeter.classList.remove("active");
    this.state = "finish-roll";
    this.finishTimer = 1.45;
    const position = this.getPlayerPosition();
    this.audio.finish(position);
    this.haptics.pulse("finish", position === 1 ? 1 : 0.7);
    this.showMessage(
      this.selectedMode === "time-trial"
        ? `TIME ATTACK COMPLETE — ${formatTime(this.player.finishTime)}`
        : position === 1
          ? "CHECKERED FLAG — VICTORY!"
          : `CHECKERED FLAG — ${ordinal(position)} PLACE`,
      2,
    );
  }

  showResults() {
    if (this.resultShown) return;
    this.resultShown = true;
    this.state = "results";
    this.ui.resultsScreen.hidden = false;
    this.ui.touchControls.hidden = true;
    this.ui.touchControls.classList.remove("racing");
    const sorted = this.getStandings();
    const position = sorted.indexOf(this.player) + 1;
    const bestLap = Math.min(...this.player.lapTimes);
    const previousTotalStars = careerStars(this.records);
    const record = this.records[this.track.id] || {};
    const previousModeStars = Number(record.modeStars?.[this.selectedMode]) || 0;
    const eventStars = calculateEventStars(this.selectedMode, position, this.player.finishTime, this.track);
    const securedModeStars = Math.max(previousModeStars, eventStars);
    this.newStarsEarned = securedModeStars - previousModeStars;
    this.lastEventStars = eventStars;
    const previousModeBest = this.selectedMode === "time-trial"
      ? record.timeTrialBest
      : this.selectedMode === "endurance"
        ? record.enduranceBest
        : record.bestRace;
    const isNewBest = !previousModeBest || this.player.finishTime < previousModeBest;
    const updatedRecord = {
      ...record,
      bestLap: Math.min(record.bestLap || Infinity, bestLap),
      modeStars: { ...(record.modeStars || {}), [this.selectedMode]: securedModeStars },
    };
    if (this.selectedMode === "time-trial") updatedRecord.timeTrialBest = Math.min(record.timeTrialBest || Infinity, this.player.finishTime);
    else if (this.selectedMode === "endurance") updatedRecord.enduranceBest = Math.min(record.enduranceBest || Infinity, this.player.finishTime);
    else updatedRecord.bestRace = Math.min(record.bestRace || Infinity, this.player.finishTime);
    this.records[this.track.id] = updatedRecord;
    this.saveRecords();

    this.career.events += 1;
    this.career.totalDrift += this.totalDriftScore;
    if (this.selectedMode !== "time-trial" && position === 1) this.career.wins += 1;
    if (this.selectedMode !== "time-trial" && position <= 3) this.career.podiums += 1;
    this.saveCareer();

    const newTotalStars = careerStars(this.records);
    const unlockedTrack = TRACKS.find((track) => track.unlockStars > previousTotalStars && track.unlockStars <= newTotalStars);
    this.renderTrackPicker();

    this.ui.resultEyebrow.textContent = unlockedTrack ? `LEVEL ${String(unlockedTrack.level).padStart(2, "0")} UNLOCKED` : isNewBest ? "NEW EVENT RECORD" : "EVENT COMPLETE";
    if (this.selectedMode === "time-trial") {
      this.ui.resultTitle.textContent = eventStars === 3 ? "GOLD RUN" : eventStars === 2 ? "SILVER RUN" : "TIME SET";
      this.ui.resultSummary.textContent = `${this.track.name} completed in ${formatTime(this.player.finishTime)}.`;
      this.ui.resultPositionLabel.textContent = "RATING";
      this.ui.resultPosition.textContent = ["", "BRONZE", "SILVER", "GOLD"][eventStars];
      this.ui.standingsWrap.hidden = true;
    } else {
      this.ui.resultTitle.textContent = position === 1 ? "VICTORY" : position <= 3 ? "PODIUM FINISH" : "RACE COMPLETE";
      this.ui.resultSummary.textContent = `${this.track.name} conquered in ${EVENT_MODES.find((mode) => mode.id === this.selectedMode).name} on ${this.selectedDifficulty.toUpperCase()}.`;
      this.ui.resultPositionLabel.textContent = "FINISH";
      this.ui.resultPosition.textContent = ordinal(position);
      this.ui.standingsWrap.hidden = false;
    }
    this.ui.resultTime.textContent = formatTime(this.player.finishTime);
    this.ui.resultBestLap.textContent = formatTime(bestLap);
    this.ui.resultDrift.textContent = this.totalDriftScore.toLocaleString();
    this.ui.resultStars.textContent = `${"★".repeat(eventStars)}${"☆".repeat(3 - eventStars)}`;
    this.ui.resultRewardText.textContent = unlockedTrack
      ? `+${this.newStarsEarned} NEW ${this.newStarsEarned === 1 ? "STAR" : "STARS"} · ${unlockedTrack.name.toUpperCase()} UNLOCKED`
      : this.newStarsEarned > 0
        ? `+${this.newStarsEarned} NEW ${this.newStarsEarned === 1 ? "STAR" : "STARS"} · ${newTotalStars}/81 CAREER`
        : `${securedModeStars}/3 EVENT STARS SECURED · ${newTotalStars}/81 CAREER`;

    const currentIndex = TRACKS.findIndex((track) => track.id === this.track.id);
    const nextTrack = TRACKS[currentIndex + 1];
    if (nextTrack && isTrackUnlocked(nextTrack, newTotalStars)) {
      this.ui.nextTrackButton.dataset.nextTrack = nextTrack.id;
      this.ui.nextTrackButton.textContent = `Level ${String(nextTrack.level).padStart(2, "0")}`;
    } else {
      delete this.ui.nextTrackButton.dataset.nextTrack;
      this.ui.nextTrackButton.textContent = nextTrack
        ? `Career · ${nextTrack.unlockStars}★`
        : newTotalStars >= TRACKS.length * EVENT_MODES.length * 3
          ? "Career complete"
          : `Career · ${newTotalStars}/81★`;
    }

    this.ui.standings.replaceChildren(...(this.selectedMode === "time-trial" ? [] : sorted.map((car, index) => {
        const item = document.createElement("li");
        if (car.isPlayer) item.classList.add("player");
        const dot = document.createElement("span");
        dot.className = "car-dot";
        dot.style.setProperty("--car-color", car.color);
        const name = document.createElement("span");
        name.className = "standing-name";
        name.textContent = car.name;
        const time = document.createElement("span");
        time.className = "standing-time";
        if (car.finishTime !== null) time.textContent = formatTime(car.finishTime);
        else {
          const gap = Math.max(0, (this.player.totalProgress - car.totalProgress) / this.track.samples.length);
          time.textContent = index < position - 1 ? "FINISHED" : `+${Math.max(0.4, gap * 13.5).toFixed(1)}s`;
        }
        item.append(dot, name, time);
        return item;
      })));
  }

  getStandings() {
    return [...this.cars].sort((a, b) => {
      if (a.finishTime !== null && b.finishTime !== null) return a.finishTime - b.finishTime;
      if (a.finishTime !== null) return -1;
      if (b.finishTime !== null) return 1;
      return b.totalProgress - a.totalProgress;
    });
  }

  getPlayerPosition() {
    return this.getStandings().indexOf(this.player) + 1;
  }

  updateCamera(dt) {
    if (!this.player) return;
    const speed = Math.hypot(this.player.vx, this.player.vy);
    const lookAhead = clamp(speed * 0.22, 0, 85);
    const targetX = this.player.x + Math.cos(this.player.angle) * lookAhead;
    const targetY = this.player.y + Math.sin(this.player.angle) * lookAhead;
    const follow = 1 - Math.exp(-dt * 4.8);
    this.camera.x = lerp(this.camera.x, targetX, follow);
    this.camera.y = lerp(this.camera.y, targetY, follow);
    const mobileAdjustment = this.viewWidth < 700 ? 0.1 : 0;
    const targetZoom = clamp(0.92 - speed / 1750 - mobileAdjustment, 0.57, 0.9);
    this.camera.zoom = lerp(this.camera.zoom, targetZoom, 1 - Math.exp(-dt * 2.2));
    this.camera.shake = Math.max(0, this.camera.shake - dt * 18);
  }

  showMessage(text, duration = 1.5) {
    this.ui.raceMessage.textContent = text;
    this.ui.raceMessage.hidden = false;
    this.messageTimer = duration;
  }

  updateHud() {
    if (!this.player) return;
    const position = this.getPlayerPosition();
    if (this.selectedMode === "time-trial") {
      const targets = timeTrialTargets(this.track);
      const rating = this.raceTime <= targets.gold ? "GOLD" : this.raceTime <= targets.silver ? "SILVER" : "BRONZE";
      const target = rating === "GOLD" ? targets.gold : rating === "SILVER" ? targets.silver : targets.bronze;
      this.ui.positionValue.textContent = rating;
      this.ui.fieldValue.textContent = formatTime(target);
    } else {
      const suffix = ordinal(position).replace(String(position), "");
      this.ui.positionValue.innerHTML = `${position}<sup>${suffix}</sup>`;
      this.ui.fieldValue.textContent = `/ ${this.cars.length}`;
    }
    const lap = Math.min(this.raceLaps, Math.max(1, this.player.completedLaps + 1));
    this.ui.lapValue.textContent = `${lap} / ${this.raceLaps}`;
    this.ui.timeValue.textContent = formatTime(this.raceTime);
    this.ui.lapTimeValue.textContent = `LAP ${formatTime(Math.max(0, this.raceTime - this.player.lapStartTime))}`;
    const kmh = Math.round(Math.hypot(this.player.vx, this.player.vy) * 0.64);
    this.ui.speedValue.textContent = String(kmh);
    this.ui.speedRing.style.setProperty("--speed-fill", `${clamp(kmh / 360, 0, 1) * 270}deg`);
    const nitro = clamp(this.player.nitro, 0, 100);
    this.ui.nitroBar.style.width = `${nitro}%`;
    this.ui.nitroPercent.textContent = `${Math.round(nitro)}%`;
  }

  updateEffects(dt) {
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vx *= 1 / (1 + dt * 2.5);
      particle.vy *= 1 / (1 + dt * 2.5);
      particle.size += particle.growth * dt;
    }
    this.particles = this.particles.filter((particle) => particle.life > 0).slice(-460);
    for (const mark of this.skidMarks) mark.life -= dt;
    this.skidMarks = this.skidMarks.filter((mark) => mark.life > 0);
  }

  spawnBoostParticle(car) {
    const spread = (Math.random() - 0.5) * 20;
    this.particles.push({
      x: car.x - Math.cos(car.angle) * 23 - Math.sin(car.angle) * spread * 0.25,
      y: car.y - Math.sin(car.angle) * 23 + Math.cos(car.angle) * spread * 0.25,
      vx: -Math.cos(car.angle) * (95 + Math.random() * 90) + (Math.random() - 0.5) * 25,
      vy: -Math.sin(car.angle) * (95 + Math.random() * 90) + (Math.random() - 0.5) * 25,
      size: 3 + Math.random() * 5,
      growth: 9,
      life: 0.2 + Math.random() * 0.18,
      maxLife: 0.38,
      color: Math.random() > 0.35 ? "#00d9ff" : "#ffffff",
      glow: true,
    });
  }

  spawnDust(car) {
    this.particles.push({
      x: car.x + (Math.random() - 0.5) * 18,
      y: car.y + (Math.random() - 0.5) * 18,
      vx: -car.vx * 0.18 + (Math.random() - 0.5) * 35,
      vy: -car.vy * 0.18 + (Math.random() - 0.5) * 35,
      size: 5 + Math.random() * 8,
      growth: 16,
      life: 0.45 + Math.random() * 0.45,
      maxLife: 0.9,
      color: this.track.theme.scenery === "alpine" ? "#9ca27f" : "#a8866d",
      glow: false,
    });
  }

  render() {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.viewWidth, this.viewHeight);

    let cameraX = this.camera.x;
    let cameraY = this.camera.y;
    let zoom = this.camera.zoom;
    if (this.state === "menu") {
      const previewPadding = this.track.roadWidth + 280;
      const fitX = this.viewWidth / (this.track.bounds.width + previewPadding * 2);
      const fitY = this.viewHeight / (this.track.bounds.height + previewPadding * 2);
      zoom = clamp(Math.min(fitX, fitY) * 1.18, 0.18, 0.62);
      cameraX = this.track.bounds.centerX + Math.cos(this.previewClock * 0.14) * 75;
      cameraY = this.track.bounds.centerY + Math.sin(this.previewClock * 0.11) * 55;
    } else if (this.camera.shake > 0) {
      cameraX += (Math.random() - 0.5) * this.camera.shake;
      cameraY += (Math.random() - 0.5) * this.camera.shake;
    }

    ctx.save();
    ctx.translate(this.viewWidth / 2, this.viewHeight / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-cameraX, -cameraY);
    this.drawWorld(ctx);
    ctx.restore();

    if (this.state !== "menu" && this.player) this.drawMinimap();
  }

  drawWorld(ctx) {
    const theme = this.track.theme;
    const bounds = this.track.bounds;
    const padding = this.track.roadWidth + 360;
    ctx.fillStyle = theme.ground;
    ctx.fillRect(
      bounds.minX - padding,
      bounds.minY - padding,
      bounds.width + padding * 2,
      bounds.height + padding * 2,
    );
    this.drawGroundDetails(ctx);
    this.drawScenery(ctx);
    this.drawTrack(ctx);
    this.drawSkidMarks(ctx);
    this.drawBoostPads(ctx);
    this.drawStartLine(ctx);
    this.drawParticles(ctx, false);

    if (this.state === "menu") this.drawPreviewCars(ctx);
    else {
      const drawOrder = [...this.cars].sort((a, b) => a.y - b.y);
      for (const car of drawOrder) this.drawCar(ctx, car);
    }
    this.drawParticles(ctx, true);
  }

  drawGroundDetails(ctx) {
    const theme = this.track.theme;
    const bounds = this.track.bounds;
    const padding = this.track.roadWidth + 330;
    const minX = bounds.minX - padding;
    const maxX = bounds.maxX + padding;
    const minY = bounds.minY - padding;
    const maxY = bounds.maxY + padding;
    ctx.save();
    ctx.strokeStyle = theme.groundAlt;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.42;
    const gridStartX = Math.floor(minX / 145) * 145;
    const gridStartY = Math.floor(minY / 145) * 145;
    for (let value = gridStartX; value <= maxX; value += 145) {
      ctx.beginPath();
      ctx.moveTo(value, minY);
      ctx.lineTo(value, maxY);
      ctx.stroke();
    }
    for (let value = gridStartY; value <= maxY; value += 145) {
      ctx.beginPath();
      ctx.moveTo(minX, value);
      ctx.lineTo(maxX, value);
      ctx.stroke();
    }
    if (theme.scenery === "harbor") {
      ctx.strokeStyle = "rgba(0,217,255,.18)";
      ctx.lineWidth = 3;
      for (let y = minY; y < maxY; y += 55) {
        ctx.beginPath();
        for (let x = minX; x < maxX; x += 28) {
          const waveY = y + Math.sin(x * 0.02 + this.previewClock) * 4;
          if (x === minX) ctx.moveTo(x, waveY);
          else ctx.lineTo(x, waveY);
        }
        ctx.stroke();
      }
    } else if (theme.scenery === "lava") {
      ctx.strokeStyle = "rgba(255,68,24,.35)";
      ctx.lineWidth = 7;
      for (let y = minY + 90; y < maxY; y += 210) {
        ctx.beginPath();
        for (let x = minX; x <= maxX; x += 45) {
          const riftY = y + Math.sin(x * 0.006 + y * 0.01) * 32;
          if (x === minX) ctx.moveTo(x, riftY);
          else ctx.lineTo(x, riftY);
        }
        ctx.stroke();
      }
    } else if (theme.scenery === "snow") {
      ctx.fillStyle = "rgba(220,247,255,.16)";
      ctx.globalAlpha = 1;
      for (let y = gridStartY; y <= maxY; y += 120) {
        for (let x = gridStartX; x <= maxX; x += 170) {
          ctx.beginPath();
          ctx.arc(x + ((y / 120) % 2) * 42, y, 3, 0, TAU);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  drawScenery(ctx) {
    for (const item of this.scenery) {
      ctx.save();
      ctx.translate(item.x, item.y);
      ctx.rotate(item.rotation);
      if (item.type === "alpine" || item.type === "snow") {
        ctx.fillStyle = "rgba(0,0,0,.28)";
        ctx.beginPath();
        ctx.ellipse(5, 8, item.size * 0.65, item.size * 0.42, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = item.type === "snow"
          ? item.variant % 2 ? "#c9eef4" : "#7db5c5"
          : item.variant % 2 ? "#285b39" : "#347346";
        for (let layer = 0; layer < 3; layer += 1) {
          ctx.beginPath();
          ctx.moveTo(0, -item.size + layer * item.size * 0.33);
          ctx.lineTo(-item.size * (0.65 - layer * 0.08), item.size * (0.35 + layer * 0.14));
          ctx.lineTo(item.size * (0.65 - layer * 0.08), item.size * (0.35 + layer * 0.14));
          ctx.closePath();
          ctx.fill();
        }
        if (item.type === "snow") {
          ctx.fillStyle = "rgba(255,255,255,.75)";
          ctx.beginPath();
          ctx.moveTo(0, -item.size);
          ctx.lineTo(-item.size * 0.22, -item.size * 0.56);
          ctx.lineTo(item.size * 0.22, -item.size * 0.56);
          ctx.closePath();
          ctx.fill();
        }
      } else if (item.type === "harbor") {
        ctx.fillStyle = "rgba(0,0,0,.3)";
        ctx.fillRect(-item.size * 0.8 + 5, -item.size * 0.45 + 6, item.size * 1.6, item.size * 0.9);
        ctx.fillStyle = ["#b13d4f", "#207d9c", "#d48835", "#5260a9"][item.variant];
        ctx.fillRect(-item.size * 0.8, -item.size * 0.45, item.size * 1.6, item.size * 0.9);
        ctx.strokeStyle = "rgba(255,255,255,.25)";
        ctx.lineWidth = 2;
        for (let line = -0.5; line <= 0.5; line += 0.5) {
          ctx.beginPath();
          ctx.moveTo(line * item.size, -item.size * 0.4);
          ctx.lineTo(line * item.size, item.size * 0.4);
          ctx.stroke();
        }
      } else if (item.type === "desert") {
        ctx.fillStyle = "rgba(0,0,0,.25)";
        ctx.beginPath();
        ctx.ellipse(5, 8, item.size * 0.5, item.size * 0.28, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = item.variant % 2 ? "#397b50" : "#4e8d55";
        ctx.fillRect(-item.size * 0.12, -item.size * 0.75, item.size * 0.24, item.size * 1.25);
        ctx.fillRect(-item.size * 0.42, -item.size * 0.22, item.size * 0.36, item.size * 0.18);
        ctx.fillRect(-item.size * 0.42, -item.size * 0.45, item.size * 0.16, item.size * 0.33);
        ctx.fillRect(item.size * 0.07, -item.size * 0.4, item.size * 0.36, item.size * 0.18);
        ctx.fillRect(item.size * 0.27, -item.size * 0.4, item.size * 0.16, item.size * 0.3);
      } else if (item.type === "lava") {
        ctx.fillStyle = "rgba(0,0,0,.4)";
        ctx.beginPath();
        ctx.arc(5, 7, item.size * 0.62, 0, TAU);
        ctx.fill();
        ctx.fillStyle = item.variant % 2 ? "#2c2225" : "#3b2926";
        ctx.beginPath();
        ctx.moveTo(-item.size * 0.62, item.size * 0.4);
        ctx.lineTo(-item.size * 0.28, -item.size * 0.62);
        ctx.lineTo(item.size * 0.12, -item.size * 0.18);
        ctx.lineTo(item.size * 0.6, item.size * 0.45);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "rgba(255,75,30,.8)";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(-item.size * 0.25, item.size * 0.18);
        ctx.lineTo(-item.size * 0.04, -item.size * 0.2);
        ctx.lineTo(item.size * 0.24, item.size * 0.12);
        ctx.stroke();
      } else if (item.type === "neon") {
        const color = item.variant % 2 ? "#ee37ff" : "#45eaff";
        ctx.fillStyle = "rgba(0,0,0,.35)";
        ctx.fillRect(-item.size * 0.6 + 5, -item.size * 0.4 + 7, item.size * 1.2, item.size * 0.8);
        ctx.strokeStyle = color;
        ctx.shadowColor = color;
        ctx.shadowBlur = 12;
        ctx.lineWidth = 3;
        ctx.strokeRect(-item.size * 0.58, -item.size * 0.38, item.size * 1.16, item.size * 0.76);
        ctx.beginPath();
        ctx.moveTo(-item.size * 0.35, 0);
        ctx.lineTo(item.size * 0.35, 0);
        ctx.stroke();
      } else {
        ctx.fillStyle = "rgba(0,0,0,.3)";
        ctx.fillRect(-item.size * 0.55 + 6, -item.size * 0.55 + 8, item.size * 1.1, item.size * 1.1);
        ctx.fillStyle = ["#332c49", "#423357", "#263a52", "#51333f"][item.variant];
        ctx.fillRect(-item.size * 0.55, -item.size * 0.55, item.size * 1.1, item.size * 1.1);
        ctx.fillStyle = item.variant % 2 ? "#00d9ff" : "#ff7b60";
        ctx.globalAlpha = 0.7;
        ctx.fillRect(-item.size * 0.34, -2, item.size * 0.68, 3);
      }
      ctx.restore();
    }
  }

  drawTrack(ctx) {
    const theme = this.track.theme;
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = theme.roadEdge;
    ctx.lineWidth = this.track.roadWidth + 56;
    ctx.stroke(this.trackPath);
    ctx.strokeStyle = theme.curbB;
    ctx.lineWidth = this.track.roadWidth + 28;
    ctx.stroke(this.trackPath);
    ctx.strokeStyle = theme.curbA;
    ctx.setLineDash([24, 24]);
    ctx.lineDashOffset = -this.previewClock * 8;
    ctx.stroke(this.trackPath);
    ctx.setLineDash([]);
    ctx.strokeStyle = theme.road;
    ctx.lineWidth = this.track.roadWidth;
    ctx.stroke(this.trackPath);
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 3;
    ctx.setLineDash([22, 30]);
    ctx.stroke(this.trackPath);
    ctx.restore();
  }

  drawStartLine(ctx) {
    const sample = this.track.samples[0];
    const rows = 2;
    const columns = 12;
    const cellWidth = this.track.roadWidth / columns;
    const cellLength = 9;
    ctx.save();
    ctx.translate(sample.x, sample.y);
    ctx.rotate(sample.angle);
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        ctx.fillStyle = (row + column) % 2 === 0 ? "#f7f7f7" : "#171921";
        ctx.fillRect(-cellLength + row * cellLength, -this.track.roadWidth / 2 + column * cellWidth, cellLength, cellWidth + 0.5);
      }
    }
    ctx.restore();
  }

  drawBoostPads(ctx) {
    for (const pad of this.boostPads) {
      const sample = this.track.samples[pad.sampleIndex];
      const pulse = 0.65 + Math.sin(this.previewClock * 4 + pad.pulse) * 0.18;
      ctx.save();
      ctx.translate(sample.x, sample.y);
      ctx.rotate(sample.angle);
      ctx.globalAlpha = pulse;
      ctx.shadowColor = "#00d9ff";
      ctx.shadowBlur = 18;
      ctx.fillStyle = "#00d9ff";
      for (let arrow = -1; arrow <= 1; arrow += 1) {
        ctx.beginPath();
        ctx.moveTo(arrow * 22 + 11, -28);
        ctx.lineTo(arrow * 22 + 24, 0);
        ctx.lineTo(arrow * 22 + 11, 28);
        ctx.lineTo(arrow * 22 + 3, 28);
        ctx.lineTo(arrow * 22 + 16, 0);
        ctx.lineTo(arrow * 22 + 3, -28);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawSkidMarks(ctx) {
    ctx.save();
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    for (const mark of this.skidMarks) {
      ctx.globalAlpha = clamp(mark.life / 4, 0, 0.26);
      ctx.strokeStyle = "#090a0d";
      ctx.beginPath();
      ctx.moveTo(mark.x1, mark.y1);
      ctx.lineTo(mark.x2, mark.y2);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawPreviewCars(ctx) {
    const samples = this.track.samples;
    const colors = [this.selectedColor, "#00d9ff", "#ffd447", "#b770ff"];
    for (let index = colors.length - 1; index >= 0; index -= 1) {
      const sampleIndex = mod(Math.floor(this.previewClock * 25 - index * 19), samples.length);
      const sample = samples[sampleIndex];
      this.drawCar(ctx, {
        color: colors[index],
        isPlayer: index === 0,
        x: sample.x + sample.normalX * (index % 2 ? 16 : -16),
        y: sample.y + sample.normalY * (index % 2 ? 16 : -16),
        angle: sample.angle,
        steerVisual: 0,
        boosting: index === 0,
        impactFlash: 0,
        id: index,
      });
    }
  }

  drawCar(ctx, car) {
    const length = 44;
    const width = 25;
    ctx.save();
    ctx.translate(car.x, car.y);
    ctx.rotate(car.angle);

    ctx.fillStyle = "rgba(0,0,0,.38)";
    ctx.beginPath();
    ctx.roundRect(-length / 2 + 5, -width / 2 + 6, length, width, 7);
    ctx.fill();

    if (car.boosting) {
      ctx.save();
      ctx.shadowColor = "#00d9ff";
      ctx.shadowBlur = 16;
      ctx.fillStyle = "#bff8ff";
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(-length / 2 - 2, side * 6 - 3);
        ctx.lineTo(-length / 2 - 15 - Math.random() * 9, side * 6);
        ctx.lineTo(-length / 2 - 2, side * 6 + 3);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.fillStyle = "#08090d";
    for (const x of [-13, 13]) {
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.translate(x, side * (width / 2 + 1));
        if (x > 0) ctx.rotate(car.steerVisual * 0.35);
        ctx.fillRect(-5, -3, 10, 6);
        ctx.restore();
      }
    }

    ctx.shadowColor = car.color;
    ctx.shadowBlur = car.isPlayer ? 15 : 5;
    ctx.fillStyle = car.impactFlash > 0 ? "#ffffff" : car.color;
    ctx.strokeStyle = "rgba(255,255,255,.5)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(length / 2, -width * 0.31);
    ctx.quadraticCurveTo(length / 2 + 2, 0, length / 2, width * 0.31);
    ctx.lineTo(length * 0.17, width / 2);
    ctx.lineTo(-length / 2, width * 0.38);
    ctx.lineTo(-length / 2, -width * 0.38);
    ctx.lineTo(length * 0.17, -width / 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    const gradient = ctx.createLinearGradient(-5, 0, 16, 0);
    gradient.addColorStop(0, "#17202b");
    gradient.addColorStop(1, "#9cc8da");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(-2, -width * 0.37);
    ctx.lineTo(12, -width * 0.31);
    ctx.lineTo(15, width * 0.31);
    ctx.lineTo(-2, width * 0.37);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "rgba(255,255,255,.75)";
    ctx.fillRect(17, -8, 3, 5);
    ctx.fillRect(17, 3, 3, 5);
    ctx.fillStyle = "#ff264d";
    ctx.fillRect(-21, -8, 3, 5);
    ctx.fillRect(-21, 3, 3, 5);

    ctx.fillStyle = "rgba(8,9,13,.8)";
    ctx.font = "900 8px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(car.id + 1).padStart(2, "0"), -9, 0);

    if (car.isPlayer && this.state !== "menu") {
      ctx.fillStyle = "white";
      ctx.shadowColor = car.color;
      ctx.shadowBlur = 9;
      ctx.beginPath();
      ctx.moveTo(0, -28);
      ctx.lineTo(-5, -36);
      ctx.lineTo(5, -36);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  drawParticles(ctx, glowing) {
    ctx.save();
    for (const particle of this.particles) {
      if (particle.glow !== glowing) continue;
      ctx.globalAlpha = clamp(particle.life / particle.maxLife, 0, 1) * (particle.glow ? 0.9 : 0.45);
      ctx.fillStyle = particle.color;
      if (particle.glow) {
        ctx.shadowColor = particle.color;
        ctx.shadowBlur = 12;
      }
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  drawMinimap() {
    const ctx = this.minimapCtx;
    const width = this.minimap.width;
    const height = this.minimap.height;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "rgba(6,8,13,.88)";
    ctx.fillRect(0, 0, width, height);
    const xs = this.track.samples.map((sample) => sample.x);
    const ys = this.track.samples.map((sample) => sample.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const padding = 16;
    const scale = Math.min((width - padding * 2) / (maxX - minX), (height - padding * 2) / (maxY - minY));
    const offsetX = (width - (maxX - minX) * scale) / 2 - minX * scale;
    const offsetY = (height - (maxY - minY) * scale) / 2 - minY * scale;
    const mapPoint = (point) => ({ x: point.x * scale + offsetX, y: point.y * scale + offsetY });

    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(255,255,255,.16)";
    ctx.lineWidth = 6;
    ctx.beginPath();
    this.track.samples.forEach((sample, index) => {
      const point = mapPoint(sample);
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    });
    ctx.closePath();
    ctx.stroke();
    ctx.strokeStyle = this.track.theme.glow;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    for (const car of this.cars) {
      const point = mapPoint(car);
      ctx.fillStyle = car.color;
      ctx.shadowColor = car.color;
      ctx.shadowBlur = car.isPlayer ? 8 : 3;
      ctx.beginPath();
      ctx.arc(point.x, point.y, car.isPlayer ? 4 : 2.5, 0, TAU);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    const start = mapPoint(this.track.samples[0]);
    ctx.fillStyle = "white";
    ctx.fillRect(start.x - 1, start.y - 5, 2, 10);
  }
}

const game = new RaceGame();

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

window.__turboCircuit = {
  game,
  startRace: () => game.startRace(),
  goToMenu: () => game.goToMenu(),
  startEvent: async ({ track = game.selectedTrackId, mode = game.selectedMode, difficulty = game.selectedDifficulty } = {}) => {
    const trackConfig = TRACKS.find((candidate) => candidate.id === track);
    const modeConfig = EVENT_MODES.find((candidate) => candidate.id === mode);
    if (!trackConfig || !modeConfig || !DIFFICULTIES[difficulty]) throw new Error("Unknown event configuration");
    game.selectedTrackId = trackConfig.id;
    game.selectedMode = modeConfig.id;
    game.selectedDifficulty = difficulty;
    await game.startRace();
  },
  skipCountdown: () => {
    if (game.state === "countdown") {
      game.countdownTime = 0;
      game.update(0.001);
    }
  },
  setAutopilot: (enabled = true) => { game.debugAutopilot = Boolean(enabled); },
  step: (seconds, dt = 1 / 60) => {
    const steps = Math.min(120000, Math.ceil(Math.max(0, seconds) / dt));
    for (let index = 0; index < steps; index += 1) game.update(dt);
    return window.__turboCircuit.getState();
  },
  getState: () => ({
    state: game.state,
    track: game.track?.id,
    mode: game.selectedMode,
    raceTime: game.raceTime,
    speed: game.player ? Math.hypot(game.player.vx, game.player.vy) : 0,
    lap: game.player?.completedLaps || 0,
    raceLaps: game.raceLaps,
    progress: game.player?.totalProgress || 0,
    trackSamples: game.track?.samples.length || 0,
    finishTime: game.player?.finishTime ?? null,
    onRoad: game.player?.onRoad ?? true,
    wallHits: game.player?.wallHits || 0,
    offRoadTime: game.player?.offRoadTime || 0,
    resetCount: game.player?.resetCount || 0,
    position: game.player ? game.getPlayerPosition() : null,
    cars: game.cars.length,
  }),
};
