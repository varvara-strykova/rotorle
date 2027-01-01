(() => {
  "use strict";

  const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const WORDS = Array.isArray(window.ROTORLE_WORDS) && window.ROTORLE_WORDS.length
    ? window.ROTORLE_WORDS
    : ["RADAR", "MINES", "SIGNS", "FLASH", "COAST", "RADIO", "RECON", "FLEET"];
  const MAX_GUESSES = 6;
  const MAX_CRIBS = 2;
  const MAX_ROTOR = 25;
  const EPOCH_DATE = new Date(2026, 0, 1); // Puzzle #1 baseline
  const KB_ROWS = [
    ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"],
    ["A", "S", "D", "F", "G", "H", "J", "K", "L"],
    ["ENTER", "Z", "X", "C", "V", "B", "N", "M", "DEL"]
  ];

  // Safe storage helpers
  function storageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }

  function localDateISO(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function puzzleNumberFor(dayISO) {
    const [y, m, d] = dayISO.split("-").map(Number);
    const local = new Date(y, m - 1, d);
    const diff = Math.round((local - EPOCH_DATE) / 86400000);
    return Math.max(1, diff + 1);
  }

  // Deterministic 32-bit hash + Mulberry32 PRNG
  function xmur3(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return () => {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return (h ^= h >>> 16) >>> 0;
    };
  }

  function mulberry32(seed) {
    let s = seed >>> 0;
    return () => {
      let t = (s += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function dailyConfig(seedKey) {
    const rand = mulberry32(xmur3(seedKey)());
    const secret = WORDS[Math.floor(rand() * WORDS.length)];
    // Offset in 1..25 so no letter ever maps to itself
    const baseShift = Math.floor(rand() * MAX_ROTOR) + 1;
    // Pre-shuffled positions for deterministic intercept cribs
    const positions = [0, 1, 2, 3, 4];
    for (let i = positions.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [positions[i], positions[j]] = [positions[j], positions[i]];
    }
    return { secret, baseShift, cribOrder: positions };
  }

  function shiftLetter(ch, offset) {
    const safe = (((offset % 26) + 26) % 26) || 1;
    const idx = (ALPHABET.indexOf(ch) + safe) % 26;
    return ALPHABET[idx];
  }

  function encipher(word, offset) {
    return [...word].map((ch) => shiftLetter(ch, offset)).join("");
  }

  function rotorOffsetForTurn(baseShift, turn, drift) {
    if (!drift) return ((baseShift - 1) % MAX_ROTOR) + 1;
    return ((baseShift + turn - 2) % MAX_ROTOR) + 1;
  }

  function scoreWordle(guess, secret) {
    const result = ["B", "B", "B", "B", "B"];
    const remaining = {};

    for (let i = 0; i < 5; i++) {
      if (guess[i] === secret[i]) {
        result[i] = "G";
      } else {
        remaining[secret[i]] = (remaining[secret[i]] || 0) + 1;
      }
    }
    for (let i = 0; i < 5; i++) {
      if (result[i] === "B" && (remaining[guess[i]] || 0) > 0) {
        result[i] = "Y";
        remaining[guess[i]] -= 1;
      }
    }
    return result;
  }

  function validateAnyFiveLetters(word) {
    if (!/^[A-Z]{5}$/.test(word)) {
      return { ok: false, msg: "Enter any 5 letters (A–Z)." };
    }
    return { ok: true };
  }

  function buildShareCard({ dayISO, puzzleNum, mode, attempts, won, rotorMatched, cribsUsed, practice }) {
    const status = won ? `${attempts.length}/${MAX_GUESSES}` : `X/${MAX_GUESSES}`;
    const tag = mode === "drift" ? "DRIFT" : "FIXED";
    const rotorTag = rotorMatched ? "ROTOR✓" : "ROTOR✕";
    const cribTag = cribsUsed === 0 ? "0-CRIB" : `${cribsUsed} CRIB`;
    const prefix = practice ? "ROTORLE PRACTICE" : `ROTORLE #${puzzleNum}`;
    const emojiMap = { G: "🟩", Y: "🟨", B: "⬛" };
    const rows = attempts.map((a) => a.grades.map((g) => emojiMap[g]).join(""));
    return [`${prefix} (${dayISO}) · ${tag} · ${status} · ${rotorTag} · ${cribTag}`, ...rows].join("\n");
  }

  // Lightweight Web Audio mechanical sound engine
  let audioCtx = null;
  let soundEnabled = storageGet("rotorle:sound") !== "0";

  function playTone(type) {
    if (!soundEnabled) return;
    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        audioCtx = new Ctx();
      }
      if (audioCtx.state === "suspended") audioCtx.resume();
      const now = audioCtx.currentTime;

      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      if (type === "key") {
        osc.type = "triangle";
        osc.frequency.setValueAtTime(190, now);
        osc.frequency.exponentialRampToValueAtTime(90, now + 0.035);
        gain.gain.setValueAtTime(0.05, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
        osc.start(now);
        osc.stop(now + 0.045);
      } else if (type === "submit") {
        osc.type = "square";
        osc.frequency.setValueAtTime(140, now);
        osc.frequency.exponentialRampToValueAtTime(75, now + 0.09);
        gain.gain.setValueAtTime(0.045, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        osc.start(now);
        osc.stop(now + 0.11);
      } else if (type === "crib") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(780, now + 0.11);
        gain.gain.setValueAtTime(0.05, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        osc.start(now);
        osc.stop(now + 0.17);
      } else if (type === "win") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(440, now);
        osc.frequency.setValueAtTime(554.37, now + 0.09);
        osc.frequency.setValueAtTime(659.25, now + 0.18);
        gain.gain.setValueAtTime(0.055, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
        osc.start(now);
        osc.stop(now + 0.44);
      }
    } catch {
      // Audio unavailable
    }
  }

  // Stats persistence
  function defaultStats() {
    return { played: 0, won: 0, streak: 0, maxStreak: 0, dist: [0, 0
