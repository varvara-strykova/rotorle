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
    return { played: 0, won: 0, streak: 0, maxStreak: 0, dist: [0, 0, 0, 0, 0, 0] };
  }

  function loadStats(m) {
    try {
      const parsed = JSON.parse(storageGet(`rotorle:stats:${m}`) || "null");
      if (!parsed) return defaultStats();
      return {
        played: Number(parsed.played) || 0,
        won: Number(parsed.won) || 0,
        streak: Number(parsed.streak) || 0,
        maxStreak: Number(parsed.maxStreak) || 0,
        dist: Array.isArray(parsed.dist) && parsed.dist.length === 6 ? parsed.dist : [0, 0, 0, 0, 0, 0]
      };
    } catch {
      return defaultStats();
    }
  }

  function recordDailyResult(m, won, guessCount) {
    const s = loadStats(m);
    s.played += 1;
    if (won) {
      s.won += 1;
      s.streak += 1;
      s.maxStreak = Math.max(s.maxStreak, s.streak);
      if (guessCount >= 1 && guessCount <= 6) s.dist[guessCount - 1] += 1;
    } else {
      s.streak = 0;
    }
    storageSet(`rotorle:stats:${m}`, JSON.stringify(s));
  }

  // DOM refs
  const TODAY = localDateISO();
  const PUZZLE_NUM = puzzleNumberFor(TODAY);

  const dateSubEl = document.getElementById("date-sub");
  const modeDescEl = document.getElementById("mode-desc");
  const practiceBadgeEl = document.getElementById("practice-badge");
  const drum1El = document.getElementById("drum-1");
  const drum2El = document.getElementById("drum-2");
  const drum3El = document.getElementById("drum-3");
  const rotorEl = document.getElementById("rotor-readout");
  const rotorGuessEl = document.getElementById("rotor-guess");
  const rotorFeedbackEl = document.getElementById("rotor-feedback");
  const interceptEl = document.getElementById("intercept-slots");
  const cribBtn = document.getElementById("btn-crib");
  const cipherGridEl = document.getElementById("cipher-grid");
  const cipherPairEl = document.getElementById("cipher-pair-readout");
  const plugListEl = document.getElementById("plug-list");
  const plugFilterHitsBtn = document.getElementById("plug-filter-hits");
  const plugFilterAllBtn = document.getElementById("plug-filter-all");
  const toastEl = document.getElementById("toast");
  const boardEl = document.getElementById("board");
  const kbEl = document.getElementById("keyboard");
  const debriefEl = document.getElementById("debrief");
  const debriefHeadingEl = document.getElementById("debrief-heading");
  const debriefCountdownEl = document.getElementById("debrief-countdown");
  const debriefCipherEl = document.getElementById("debrief-cipher");
  const shareEl = document.getElementById("share-card");
  const copyBtn = document.getElementById("copy-btn");
  const practiceBtn = document.getElementById("btn-practice");
  const dailyBtn = document.getElementById("btn-daily");
  const soundBtn = document.getElementById("btn-sound");
  const soundOnIcon = document.getElementById("icon-sound-on");
  const soundOffIcon = document.getElementById("icon-sound-off");
  const fixedBtn = document.getElementById("btn-fixed");
  const driftBtn = document.getElementById("btn-drift");
  const statsBtn = document.getElementById("btn-stats");
  const helpBtn = document.getElementById("btn-help");
  const helpModal = document.getElementById("modal-help");
  const statsModal = document.getElementById("modal-stats");
  const statTabFixed = document.getElementById("stat-tab-fixed");
  const statTabDrift = document.getElementById("stat-tab-drift");
  const statKpisEl = document.getElementById("stat-kpis");
  const distListEl = document.getElementById("dist-list");
  const statsCountdownEl = document.getElementById("stats-countdown");

  dateSubEl.textContent = `#${PUZZLE_NUM} · ${TODAY} · DAILY CIPHER`;

  if (rotorGuessEl) {
    rotorGuessEl.innerHTML = Array.from({ length: MAX_ROTOR }, (_, i) => {
      const n = i + 1;
      return `<option value="${n}">R+${n}</option>`;
    }).join("");
  }

  // State
  let mode = "fixed";
  let practice = false;
  let practiceCounter = 0;
  let secret = "RADAR";
  let baseShift = 1;
  let cribOrder = [0, 1, 2, 3, 4];
  let cribs = [];
  let attempts = [];
  let current = "";
  let rotorGuess = 1;
  let rotorMatched = false;
  let gameOver = false;
  let keyGrades = {};
  let selectedPlain = null;
  let plugFilter = "hits";
  let statsMode = "fixed";
  let lastRevealRow = -1;
  let lastRotorTick = false;

  function storageKey(m) {
    return `rotorle:${TODAY}:${m}`;
  }

  function showToast(msg, isError = false) {
    toastEl.textContent = msg;
    toastEl.classList.toggle("error", isError);
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      toastEl.textContent = "";
      toastEl.classList.remove("error");
    }, 2400);
  }

  function activeOffset() {
    const turn = Math.min(attempts.length + 1, MAX_GUESSES);
    return rotorOffsetForTurn(baseShift, turn, mode === "drift");
  }

  function finalOffset() {
    const turn = Math.max(1, attempts.length);
    return rotorOffsetForTurn(baseShift, turn, mode === "drift");
  }

  function getGuessedLettersSet() {
    const guessed = new Set();
    if (gameOver) {
      for (const ch of ALPHABET) guessed.add(ch);
      return guessed;
    }
    for (const att of attempts) {
      for (const ch of att.guess) guessed.add(ch);
    }
    return guessed;
  }

  function updateSoundUI() {
    soundBtn.setAttribute("aria-pressed", String(soundEnabled));
    soundOnIcon.hidden = !soundEnabled;
    soundOffIcon.hidden = soundEnabled;
  }

  function renderTelemetry() {
    modeDescEl.textContent = mode === "drift"
      ? "Rotor advances +1 per valid guess"
      : "Rotor locked for the day";
    practiceBadgeEl.hidden = !practice;

    const offset = gameOver ? finalOffset() : activeOffset();
    const codedWord = encipher(secret, offset);

    drum1El.textContent = mode === "drift" ? "II" : "I";
    drum2El.textContent = "?";
    drum3El.textContent = gameOver ? String(offset).padStart(2, "0").slice(-1) : "?";

    if (lastRotorTick) {
      drum3El.classList.remove("tick");
      void drum3El.offsetWidth;
      drum3El.classList.add("tick");
      lastRotorTick = false;
    }

    rotorEl.textContent = gameOver ? `R+${offset}` : "R+?";
    if (rotorGuessEl) {
      rotorGuessEl.value = String(rotorGuess);
      rotorGuessEl.disabled = gameOver;
    }

    interceptEl.innerHTML = "";
    for (let i = 0; i < 5; i++) {
      const slot = document.createElement("span");
      const isCrib = cribs.includes(i);
      slot.className = "intercept-slot lit";
      slot.textContent = codedWord[i];
      slot.title = isCrib
        ? `Cribbed coded slot ${i + 1}: ${codedWord[i]}`
        : `Coded target letter ${codedWord[i]}`;
      interceptEl.appendChild(slot);
    }

    const remaining = MAX_CRIBS - cribs.length;
    cribBtn.textContent = `Crib (${remaining})`;
    cribBtn.disabled = gameOver || remaining <= 0;

    if (rotorFeedbackEl) {
      const lastAtt = attempts[attempts.length - 1];
      if (!lastAtt) {
        rotorFeedbackEl.textContent = "Decode the intercept word (any 5 letters) and guess the rotor offset.";
      } else if (lastAtt.rotor_delta === 0) {
        rotorFeedbackEl.textContent = `Rotor R+${lastAtt.rotor_guess} is EXACT.`;
      } else {
        const dir = lastAtt.rotor_delta < 0 ? "higher" : "lower";
        rotorFeedbackEl.textContent = `Rotor R+${lastAtt.rotor_guess} is off — try ${dir}.`;
      }
    }
  }

  function gradeLabel(g) {
    if (g === "G") return "Correct position";
    if (g === "Y") return "Correct letter, wrong position";
    if (g === "C") return "Intercept crib";
    return "Not in word";
  }

  function renderCipherStrip() {
    const offset = gameOver ? finalOffset() : activeOffset();
    const guessedLetters = getGuessedLettersSet();

    if (selectedPlain) {
      cipherPairEl.textContent = guessedLetters.has(selectedPlain)
        ? `${selectedPlain} → ${shiftLetter(selectedPlain, offset)}`
        : `${selectedPlain} → ?`;
    } else {
      cipherPairEl.textContent = "R+?";
    }

    cipherGridEl.innerHTML = "";
    for (const ch of ALPHABET) {
      const cell = document.createElement("button");
      cell.type = "button";
      const grade = keyGrades[ch] || "";
      const isRevealed = guessedLetters.has(ch);
      const lamp = shiftLetter(ch, offset);

      cell.className = "cipher-cell"
        + (grade ? ` ${grade}` : "")
        + (selectedPlain === ch ? " selected" : "")
        + (isRevealed ? "" : " unknown-letter");
      cell.innerHTML = `<span class="c-plain">${ch}</span><span class="c-lamp">${isRevealed ? lamp : "·"}</span>`;
      cell.setAttribute(
        "aria-label",
        isRevealed
          ? `${ch} shifts to ${lamp}${grade ? `, ${gradeLabel(grade)}` : ""}`
          : `${ch}, unguessed letter`
      );
      cell.addEventListener("click", () => {
        selectedPlain = selectedPlain === ch ? null : ch;
        playTone("key");
        renderCipherStrip();
        renderPlugboard();
        renderBoard();
      });
      cipherGridEl.appendChild(cell);
    }
  }

  function collectPlugHints() {
    const plugs = [];
    const seen = new Set();
    const curOff = gameOver ? finalOffset() : activeOffset();
    const codedWord = encipher(secret, curOff);

    for (const pos of cribs) {
      const lamp = codedWord[pos];
      plugs.push({
        type: "C",
        letter: lamp,
        lamp,
        rotor: "?",
        pos: pos + 1,
        turn: "CRIB",
        plainForHighlight: gameOver ? secret[pos] : null,
        status: "Intercept crib",
        meta: `Coded slot <strong>${pos + 1}</strong> · Lamp <strong>${lamp}</strong>`
      });
    }

    attempts.forEach((att, rIdx) => {
      for (let c = 0; c < 5; c++) {
        const ch = att.guess[c];
        const grade = att.grades[c];
        const lamp = att.lamp[c];
        const key = `${ch}:${c}:${att.rotor_guess}:${grade}`;
        if (seen.has(key)) continue;
        seen.add(key);
        plugs.push({
          type: grade,
          letter: ch,
          lamp,
          rotor: att.rotor_guess,
          pos: c + 1,
          turn: `T${rIdx + 1}`,
          plainForHighlight: ch,
          status: gradeLabel(grade),
          meta: `Guess R+<strong>${att.rotor_guess} → ${lamp}</strong> · Pos <strong>${c + 1}</strong>`
        });
      }
    });

    const rank = { G: 0, Y: 1, C: 2, B: 3 };
    plugs.sort((a, b) => (rank[a.type] - rank[b.type]) || (a.pos - b.pos) || a.letter.localeCompare(b.letter));
    return plugs;
  }

  function renderPlugboard() {
    const allPlugs = collectPlugHints();
    const hitPlugs = allPlugs.filter((p) => p.type !== "B");
    const visible = plugFilter === "all" ? allPlugs : hitPlugs;

    plugFilterHitsBtn.textContent = `Hits (${hitPlugs.length})`;
    plugFilterAllBtn.textContent = `All (${allPlugs.length})`;
    plugFilterHitsBtn.classList.toggle("active", plugFilter === "hits");
    plugFilterHitsBtn.setAttribute("aria-pressed", String(plugFilter === "hits"));
    plugFilterAllBtn.classList.toggle("active", plugFilter === "all");
    plugFilterAllBtn.setAttribute("aria-pressed", String(plugFilter === "all"));

    plugListEl.innerHTML = "";
    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "plug-empty";
      empty.textContent = allPlugs.length
        ? "No matching letter hits yet. Switch to All to inspect absent plugs."
        : "Submit a guess or reveal a crib to patch hint plugs showing each letter, rotor, and position.";
      plugListEl.appendChild(empty);
      return;
    }

    for (const p of visible) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isSelected = Boolean(selectedPlain && p.plainForHighlight === selectedPlain);
      btn.className = `plug ${p.type}` + (isSelected ? " selected" : "");
      btn.setAttribute(
        "aria-label",
        `${p.letter}, ${p.status}, position ${p.pos}, rotor R+${p.rotor}${p.type === "C" ? "" : ` shifting to ${p.lamp}`}`
      );
      btn.innerHTML =
        `<span class="plug-socket" aria-hidden="true">` +
          `<span class="plug-pins"><span class="plug-pin"></span><span class="plug-pin"></span></span>` +
          `<span class="plug-letter">${p.letter}</span>` +
        `</span>` +
        `<span class="plug-top">` +
          `<span class="plug-status">${p.status}</span>` +
          `<span class="plug-turn">${p.turn}</span>` +
        `</span>` +
        `<span class="plug-meta">${p.meta}</span>`;

      if (p.plainForHighlight) {
        btn.addEventListener("click", () => {
          selectedPlain = selectedPlain === p.plainForHighlight ? null : p.plainForHighlight;
          playTone("key");
          renderCipherStrip();
          renderPlugboard();
          renderBoard();
        });
      }
      plugListEl.appendChild(btn);
    }
  }

  function renderBoard() {
    boardEl.innerHTML = "";

    for (let r = 0; r < MAX_GUESSES; r++) {
      const wrap = document.createElement("div");
      const isCurrentRow = r === attempts.length && !gameOver;
      wrap.className = "row-wrap" + (isCurrentRow ? " current" : "");
      wrap.dataset.row = String(r);

      const tiles = document.createElement("div");
      tiles.className = "tiles";
      const lamps = document.createElement("div");
      lamps.className = "lamp-grid";

      const att = attempts[r];
      const animateRow = r === lastRevealRow;

      for (let c = 0; c < 5; c++) {
        const tile = document.createElement("div");
        tile.className = "tile";
        const lampCell = document.createElement("div");
        lampCell.className = "lamp-cell";
        const bulb = document.createElement("span");
        bulb.className = "bulb";

        if (att) {
          tile.textContent = att.guess[c];
          tile.classList.add(att.grades[c]);
          if (selectedPlain && att.guess[c] === selectedPlain) {
            tile.classList.add("matched-letter");
          }
          bulb.textContent = att.lamp[c];
          bulb.classList.add("lit");
          if (animateRow) {
            tile.classList.add("reveal");
            tile.style.animationDelay = `${c * 75}ms`;
            bulb.classList.add("ignite");
            bulb.style.animationDelay = `${c * 75 + 110}ms`;
          }
          lampCell.appendChild(bulb);
        } else {
          const ch = isCurrentRow ? (current[c] || "") : "";
          tile.textContent = ch;
          if (ch) tile.classList.add("filled");
          bulb.textContent = ch ? shiftLetter(ch, rotorGuess) : "·";
          lampCell.appendChild(bulb);
        }

        tiles.appendChild(tile);
        lamps.appendChild(lampCell);
      }

      const meta = document.createElement("div");
      meta.className = "row-meta" + (isCurrentRow ? " active" : "");
      if (att) {
        const badge = att.rotor_delta === 0 ? "✓" : (att.rotor_delta < 0 ? "↑" : "↓");
        meta.innerHTML = `<span class="meta-label">R+${att.rotor_guess}</span><span class="meta-rotor">${badge}</span>`;
      } else if (isCurrentRow) {
        meta.innerHTML = `<span class="meta-label">Guess</span><span class="meta-rotor">R+${rotorGuess}</span>`;
      } else {
        meta.innerHTML = `<span class="meta-label">T${r + 1}</span>`;
      }

      wrap.appendChild(tiles);
      wrap.appendChild(lamps);
      wrap.appendChild(meta);
      boardEl.appendChild(wrap);
    }

    lastRevealRow = -1;
  }

  function updateKeyGrades() {
    const rank = { B: 1, Y: 2, G: 3 };
    keyGrades = {};
    for (const att of attempts) {
      for (let i = 0; i < 5; i++) {
        const ch = att.guess[i];
        const g = att.grades[i];
        if ((rank[g] || 0) > (rank[keyGrades[ch]] || 0)) keyGrades[ch] = g;
      }
    }
  }

  function renderKeyboard() {
    kbEl.innerHTML = "";
    for (const row of KB_ROWS) {
      const rowEl = document.createElement("div");
      rowEl.className = "kb-row";
      for (const k of row) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "key" + (k.length > 1 ? " wide" : "");
        btn.textContent = k;
        btn.setAttribute("aria-label", k === "DEL" ? "Delete letter" : k === "ENTER" ? "Submit guess" : k);
        if (keyGrades[k]) btn.classList.add(keyGrades[k]);
        btn.addEventListener("click", (e) => {
          e.currentTarget.blur();
          handleKey(k);
        });
        rowEl.appendChild(btn);
      }
      kbEl.appendChild(rowEl);
    }
  }

  function saveState(won, lost, shareCard) {
    if (practice) return;
    storageSet(storageKey(mode), JSON.stringify({
      attempts,
      cribs,
      rotorGuess,
      rotorMatched,
      gameOver,
      won,
      lost,
      shareCard
    }));
  }

  function showDebrief(won, shareCard) {
    debriefEl.classList.add("show");
    const prefix = practice ? "Practice complete" : "";
    const off = finalOffset();
    debriefHeadingEl.textContent = won
      ? `${prefix ? prefix + " · " : ""}Decrypted in ${attempts.length}/${MAX_GUESSES}`
      : `Signal lost · Target: ${secret} (R+${off})`;

    debriefCipherEl.innerHTML =
      `<span>Target: <strong>${secret}</strong></span>` +
      `<span>Rotor: <strong>R+${off}</strong> (${rotorMatched ? "Matched" : "Missed"})</span>` +
      `<span>Coded: <strong>${encipher(secret, off)}</strong></span>`;

    shareEl.textContent = shareCard;
    dailyBtn.hidden = !practice;
    updateCountdowns();
  }

  function loadMode(nextMode, startPractice = false) {
    mode = nextMode;
    practice = startPractice;
    current = "";
    selectedPlain = null;
    lastRevealRow = -1;
    lastRotorTick = false;

    fixedBtn.classList.toggle("active", mode === "fixed");
    driftBtn.classList.toggle("active", mode === "drift");

    if (practice) {
      practiceCounter += 1;
      const cfg = dailyConfig(`practice:${Date.now()}:${practiceCounter}:${mode}`);
      secret = cfg.secret;
      baseShift = cfg.baseShift;
      cribOrder = cfg.cribOrder;
      attempts = [];
      cribs = [];
      rotorGuess = 1;
      rotorMatched = false;
      gameOver = false;
      debriefEl.classList.remove("show");
      showToast(`Practice skirmish started (${mode.toUpperCase()}).`);
    } else {
      const cfg = dailyConfig(`${TODAY}:${mode}`);
      secret = cfg.secret;
      baseShift = cfg.baseShift;
      cribOrder = cfg.cribOrder;

      let saved = null;
      try {
        saved = JSON.parse(storageGet(storageKey(mode)) || "null");
      } catch {
        saved = null;
      }

      if (saved) {
        attempts = Array.isArray(saved.attempts) ? saved.attempts : [];
        cribs = Array.isArray(saved.cribs) ? saved.cribs : [];
        rotorGuess = Number(saved.rotorGuess) || 1;
        rotorMatched = Boolean(saved.rotorMatched);
        gameOver = Boolean(saved.gameOver);
        if (gameOver && saved.shareCard) {
          showDebrief(Boolean(saved.won), saved.shareCard);
        } else {
          debriefEl.classList.remove("show");
        }
      } else {
        attempts = [];
        cribs = [];
        rotorGuess = 1;
        rotorMatched = false;
        gameOver = false;
        debriefEl.classList.remove("show");
      }
    }

    updateKeyGrades();
    renderTelemetry();
    renderCipherStrip();
    renderPlugboard();
    renderBoard();
    renderKeyboard();
  }

  function shakeCurrentRow() {
    const row = boardEl.querySelector(`.row-wrap[data-row="${attempts.length}"]`);
    if (!row) return;
    row.classList.remove("shake");
    void row.offsetWidth;
    row.classList.add("shake");
  }

  function submitGuess() {
    if (gameOver) return;
    const check = validateAnyFiveLetters(current);
    if (!check.ok) {
      shakeCurrentRow();
      showToast(check.msg, true);
      return;
    }

    const turn = attempts.length + 1;
    const trueOffset = rotorOffsetForTurn(baseShift, turn, mode === "drift");
    const delta = rotorGuess - trueOffset;
    const attempt = {
      guess: current,
      lamp: encipher(current, rotorGuess),
      grades: scoreWordle(current, secret),
      rotor_guess: rotorGuess,
      rotor_offset: trueOffset,
      rotor_delta: delta
    };

    attempts.push(attempt);
    lastRevealRow = attempts.length - 1;
    const wordOk = current === secret;
    rotorMatched = delta === 0;
    const won = wordOk && rotorMatched;
    const lost = !won && attempts.length >= MAX_GUESSES;
    current = "";
    gameOver = won || lost;
    if (mode === "drift" && !gameOver) lastRotorTick = true;

    playTone(won ? "win" : "submit");

    if (wordOk && !rotorMatched) {
      showToast(`Word matches! Adjust rotor guess (currently R+${rotorGuess}).`);
    }

    const shareCard = gameOver
      ? buildShareCard({
          dayISO: TODAY,
          puzzleNum: PUZZLE_NUM,
          mode,
          attempts,
          won,
          rotorMatched,
          cribsUsed: cribs.length,
          practice
        })
      : null;

    saveState(won, lost, shareCard);
    if (gameOver) {
      if (!practice) recordDailyResult(mode, won, attempts.length);
      showDebrief(won, shareCard);
    }

    updateKeyGrades();
    renderTelemetry();
    renderCipherStrip();
    renderPlugboard();
    renderBoard();
    renderKeyboard();
  }

  function revealCrib() {
    if (gameOver || cribs.length >= MAX_CRIBS) return;
    const nextPos = cribOrder.find((pos) => !cribs.includes(pos));
    if (nextPos === undefined) return;
    cribs.push(nextPos);
    playTone("crib");
    const codedChar = encipher(secret, activeOffset())[nextPos];
    showToast(`Crib locked: coded slot ${nextPos + 1} is "${codedChar}".`);

    saveState(false, false, null);
    renderTelemetry();
    renderCipherStrip();
    renderPlugboard();
  }

  function handleKey(key) {
    if (gameOver) return;
    if (key === "DEL" || key === "BACKSPACE") {
      if (!current.length) return;
      current = current.slice(0, -1);
      playTone("key");
      renderBoard();
    } else if (key === "ENTER") {
      submitGuess();
    } else if (/^[A-Z]$/.test(key) && current.length < 5) {
      current += key;
      playTone("key");
      renderBoard();
    }
  }

  async function copyShareCard() {
    const text = shareEl.textContent;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showToast("Share card copied.");
        return;
      }
      throw new Error("Clipboard API unavailable");
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        showToast(ok ? "Share card copied." : "Copy blocked — select text manually.", !ok);
      } catch {
        showToast("Copy blocked — select text manually.", true);
      }
    }
  }

  // Modals & Stats
  function anyModalOpen() {
    return !helpModal.hidden || !statsModal.hidden;
  }

  function openModal(modal) {
    modal.hidden = false;
    const closeBtn = modal.querySelector("[data-close]");
    if (closeBtn) closeBtn.focus();
  }

  function closeModal(modal) {
    modal.hidden = true;
  }

  function renderStats(m) {
    statsMode = m;
    statTabFixed.classList.toggle("active", m === "fixed");
    statTabFixed.setAttribute("aria-selected", String(m === "fixed"));
    statTabDrift.classList.toggle("active", m === "drift");
    statTabDrift.setAttribute("aria-selected", String(m === "drift"));

    const s = loadStats(m);
    const winPct = s.played ? Math.round((s.won / s.played) * 100) : 0;
    statKpisEl.innerHTML = [
      { v: s.played, l: "Played" },
      { v: `${winPct}%`, l: "Win %" },
      { v: s.streak, l: "Streak" },
      { v: s.maxStreak, l: "Max" }
    ].map((k) => `<div class="kpi"><div class="kpi-val">${k.v}</div><div class="kpi-label">${k.l}</div></div>`).join("");

    const maxDist = Math.max(1, ...s.dist);
    distListEl.innerHTML = s.dist.map((count, idx) => {
      const pct = Math.max(8, Math.round((count / maxDist) * 100));
      const lastAtt = attempts[attempts.length - 1];
      const highlight = !practice && gameOver && mode === m && attempts.length === idx + 1 && lastAtt?.guess === secret && rotorMatched;
      return `<div class="dist-row"><span>${idx + 1}</span><div class="dist-bar-wrap"><div class="dist-bar${highlight ? " hi" : ""}" style="width:${pct}%">${count}</div></div></div>`;
    }).join("");
  }

  function updateCountdowns() {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const sec = Math.max(0, Math.floor((next - now) / 1000));
    const hh = String(Math.floor(sec / 3600)).padStart(2, "0");
    const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
    const ss = String(sec % 60).padStart(2, "0");
    const formatted = `${hh}:${mm}:${ss}`;
    statsCountdownEl.textContent = formatted;
    if (debriefCountdownEl) debriefCountdownEl.textContent = `Next cipher in ${formatted}`;
  }

  // Event listeners
  if (rotorGuessEl) {
    rotorGuessEl.addEventListener("change", (e) => {
      rotorGuess = Number(e.target.value) || 1;
      playTone("key");
      renderBoard();
      renderCipherStrip();
    });
  }
  fixedBtn.addEventListener("click", (e) => {
    e.currentTarget.blur();
    loadMode("fixed", false);
  });
  driftBtn.addEventListener("click", (e) => {
    e.currentTarget.blur();
    loadMode("drift", false);
  });
  cribBtn.addEventListener("click", (e) => {
    e.currentTarget.blur();
    revealCrib();
  });
  plugFilterHitsBtn.addEventListener("click", (e) => {
    e.currentTarget.blur();
    plugFilter = "hits";
    playTone("key");
    renderPlugboard();
  });
  plugFilterAllBtn.addEventListener("click", (e) => {
    e.currentTarget.blur();
    plugFilter = "all";
    playTone("key");
    renderPlugboard();
  });
  copyBtn.addEventListener("click", (e) => {
    e.currentTarget.blur();
    copyShareCard();
  });
  practiceBtn.addEventListener("click", (e) => {
    e.currentTarget.blur();
    loadMode(mode, true);
  });
  dailyBtn.addEventListener("click", (e) => {
    e.currentTarget.blur();
    loadMode(mode, false);
  });
  soundBtn.addEventListener("click", (e) => {
    e.currentTarget.blur();
    soundEnabled = !soundEnabled;
    storageSet("rotorle:sound", soundEnabled ? "1" : "0");
    updateSoundUI();
    if (soundEnabled) playTone("key");
  });
  helpBtn.addEventListener("click", (e) => {
    e.currentTarget.blur();
    openModal(helpModal);
  });
  statsBtn.addEventListener("click", (e) => {
    e.currentTarget.blur();
    renderStats(mode);
    updateCountdowns();
    openModal(statsModal);
  });
  statTabFixed.addEventListener("click", () => renderStats("fixed"));
  statTabDrift.addEventListener("click", () => renderStats("drift"));

  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(document.getElementById(btn.dataset.close)));
  });

  [helpModal, statsModal].forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeModal(backdrop);
    });
  });

  window.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") {
      if (!helpModal.hidden) closeModal(helpModal);
      if (!statsModal.hidden) closeModal(statsModal);
      return;
    }
    if (anyModalOpen() || document.activeElement === rotorGuessEl) return;
    if (e.key === "Enter" && e.target.closest?.("summary")) return;
    const upper = e.key.toUpperCase();
    if (upper === "ENTER" || upper === "BACKSPACE" || /^[A-Z]$/.test(upper)) {
      if (upper === "ENTER") e.preventDefault();
      handleKey(upper);
    }
  });

  updateSoundUI();
  loadMode("fixed", false);
  updateCountdowns();
  setInterval(updateCountdowns, 1000);
})();
