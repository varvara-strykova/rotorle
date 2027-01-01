# rotorle

WWII-themed daily Wordle variant with an Enigma-style rotor lampboard, Fixed vs. Drift modes, interactive cipher strip, and intercept cribs—built as a zero-backend static site for GitHub Pages.

## Live Demo
https://varvara-strykova.github.io/rotorle/

## Features
- **383 curated 5-letter target words** across radio, naval, aviation, cipher, and tactical themes (`words.js`).
- **Fixed vs. Drift rotor modes:**
  - **FIXED:** Rotor offset (`R+1` to `R+13`) stays locked all day.
  - **DRIFT:** Rotor advances `+1` after every valid guess.
- **Aligned 5-bulb lampboard:** Shows each guess enciphered directly below its corresponding tile, with no letter ever mapping to itself.
- **Always-visible Alphabet & Rotor panel:** Live 13×2 `A–Z` reference showing each letter's active shifted lamp letter and color-coded guess status.
- **Plugboard Hints & Intercept Cribs:** Every guess patches color-coded Enigma-style hint plugs showing the guessed letter, rotor offset & lamp output, position (`Pos 1–5`), and status (`Correct position`, `Correct letter, wrong position`, or `Not in word` via the `Hits`/`All` filter). Request up to 2 enciphered target cribs when stuck (clean `0-CRIB` solves are stamped on share cards).
- **Daily progression & polish:** Service Record stats (Played, Win %, Streak, Max, Guess Distribution per mode), midnight countdown, Practice Skirmish mode, Field Briefing modal, flip/bulb animations, and optional synthesized Web Audio sound effects.
- **Zero backend:** Everything runs client-side with `localStorage` persistence and clipboard fallbacks.

## Files
- `index.html` — Semantic layout, telemetry panel, modals, and keyboard container
- `styles.css` — WWII signals-desk theme, aligned lampboard grid, animations, and responsive styling
- `app.js` — Deterministic daily seeding, rotor cipher logic, scoring, audio, stats, and UI state
- `words.js` — Curated 5-letter target word list
