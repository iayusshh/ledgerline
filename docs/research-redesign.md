# Research: the 2026-12 client redesign

What changed, why, and the constraints any later edit to the client must keep.

## Brief (settled with the user)
- Bold fintech, not the old paper "Passbook". No sidebar. No generic AI typography.
- Dark-first with a light variant. Accent: electric lime on violet-black.
- Floating dock for navigation on every screen size.
- Glossy 3D art generated with Codex: 17 category renders, empty/onboarding scenes, success art,
  background ribbons. Shipped as WebP, lazy-loaded.
- Rich motion via the `motion` package, fully toned down under `prefers-reduced-motion`.
- Haptics: Android `navigator.vibrate` plus the iOS 18 Safari switch-checkbox trick.
- Every existing screen in scope (auth, overview, ledger + sheet, import, budgets). No new Rules screen.
- Keep the name Ledgerline, new mark and favicon.

## Decisions
### Type
`Unbounded` (display: headlines and big money figures) + `Geist` (UI and body). Unbounded is wide and
loud, which carries a ₹ figure at 64px+ without looking like a template; Geist keeps forms and lists
quiet. Both are Google Fonts variable fonts, one request. Every amount uses `tabular-nums` so columns
and count-ups never jitter. The design database suggested Orbitron/JetBrains Mono (too cyberpunk) and
Space Grotesk/Inter (the default AI pairing); both rejected.

### Colour
| Token | Dark | Light |
|---|---|---|
| `--bg` | `#0B0814` | `#F4F2FA` |
| `--surface` | `#151022` | `#FFFFFF` |
| `--raised` | `#1E172E` | `#ECE8F6` |
| `--ink` | `#F4F1FB` | `#140F20` |
| `--muted` | `#A49CBA` | `#5E5672` |
| `--lime` | `#C6FF3D` | `#C6FF3D` (fills only, never text on white) |
| `--violet` | `#8B6CFF` | `#5B3DF5` |
| `--danger` | `#FF6B88` | `#D0264A` |
| `--warn` | `#FFC15E` | `#A55F00` |

Lime is always a fill with dark ink on it (contrast ~16:1). On light surfaces lime vs white is ~1.2:1, so
selected lime pills get an inset `--lime-edge` ring, and the chart's peak day uses `--peak` (ink in light, lime in
dark). Small status chips mix their tone 20% toward `--ink` to clear 4.5:1. `light-dark()` only takes colours:
`--shadow` is switched per theme with selectors instead. Text links and active states use violet in
light mode, lime in dark mode. Category art carries the colour; the chrome stays near-neutral.

### Motion (`motion` v15)
v15 exports `motion` from an async entry (`framer-motion/async`): same `motion.div` API, but the
animation features are code-split. `AnimatePresence`, `LayoutGroup`, `MotionConfig`,
`useReducedMotion`, `useSpring` are unchanged. `<MotionConfig reducedMotion="user">` at the root
turns transform/layout animations into instant changes for users who ask for less motion.

Vocabulary, used everywhere so it feels like one product:
- Springs `{ stiffness: 420, damping: 34 }` for UI (dock pill, toggles), softer `{ 260, 28 }` for cards.
- Stagger lists 40ms per item, cap the delay at ~400ms so long ledgers don't crawl in.
- Shared `layoutId` for the dock indicator and the import mode pill.
- Count-up for money figures (spring on a motion value, rounded to paise).
- Exit is faster than enter.

### Haptics
`client/src/haptics.ts`. One function, `haptic(kind)` with `tap | success | warn | error`.
- Android/Chrome: `navigator.vibrate(pattern)`.
- iOS 18+ Safari: no vibrate API. Toggling an `<input type="checkbox" switch>` via its `<label>` inside a
  user gesture makes Safari play the system switch haptic. We keep one hidden label in the DOM and
  `.click()` it. Only a single light tap is possible, so every kind maps to one tap on iOS.
- Silently does nothing elsewhere and under reduced motion.
Must be called synchronously from a user event (click/submit), or iOS ignores it. So on iOS only the tap
that starts an action plays; the success/error patterns fired from mutation callbacks are Android-only. While a
modal `<dialog>` is open the rest of the page is inert, so the hidden switch is moved into the open dialog.

### Art pipeline
`codex exec` with Codex's built-in `image_generation` tool, five parallel batches, one shared style
paragraph (lighting, materials, palette, framing, transparent background, no text). Sources (1024px
RGBA PNG, ~1.5 MB) stay out of git; `client/scripts/` is not needed, conversion is a one-off `sharp`
call to 512px WebP into `client/public/art/`. Category file names are the lowercase category.

## Screens added after the redesign (Dec 2026)
Built on the same tokens and motion vocabulary, no new dependencies.
- **Gmail sync progress** (`GmailImport.tsx`, `import.css`): a 10px lime track on `--raised` with a
  `--lime-edge` inset, width = done/total with a 400ms CSS width transition. While Gmail is still being
  searched (`total` null) a 30% segment sweeps across with a CSS keyframe on `transform`; nothing else
  animates that element, so it doesn't clash with `motion`. Reduced motion shows a static, faded full bar.
  The label is a `role="status"` live region ("Reading 120 of 435 emails"), and the track is a
  `role="progressbar"` with `aria-valuenow`/`aria-valuemax`. Haptic success/warn/error fires when polling
  sees the sync finish (Android only; iOS needs a user gesture).
- **Gmail results**: the receipt card shows counts in one line and lists only the failed emails, because a
  sync can cover hundreds of messages.
- **Email files help** (`Import.tsx` `EmlSteps`): a native `<details>` disclosure, so it needs no state and
  works with the keyboard and screen readers. Numbered steps per mail app, markers in `--muted`, 60ch max.
- **Repaid to cards** (`Overview.tsx`): a third `<dl>` row under Spent/Received, shown only when non-zero,
  in `--ink` (not a lime figure: it isn't spending). The statement column became
  `minmax(max-content, .8fr)` so lakh-size totals don't run into the daily chart.
- **New categories** Card repayment and Self transfer map to existing art through `SHARED_ART` in `ui.tsx`
  instead of new renders, and are left out of the budget category picker (`BUDGET_CATEGORIES`).

## FAQ
**Why not keep the sidebar on desktop?** The user explicitly asked for none. The dock carries four
destinations plus theme and sign-out, which is under the five-item limit for bottom navigation.

**Why WebP at 512px?** The largest display slot is ~240 CSS px (sheet header), so 512px covers 2x
screens. Each file lands around 20-60 KB.

**Why not GSAP?** Layout and shared-element animation (dock pill, list reflow on filter) is where
`motion` is strongest, and it plays nicely with React state. GSAP would need manual cleanup per effect.

**Is the iOS haptic trick safe?** It relies on Safari's own switch control, no private API. If Apple
changes it, the call becomes a no-op; nothing breaks.

**Does the redesign change the API or data?** No. Client only.
