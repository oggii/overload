# Design

Visual system for **Overload**. Follows the discipline of `rawmantikos-elo/DESIGN.md`, re-themed from Thresh to Ryze.

## Theme: dark, tinted indigo. Ryze.

The scene: a second monitor next to a running League game, glanced at for a second between fights. The game is dark,
saturated and busy, so the panel is dark too, with one light source: the arcane blue of Ryze's runes.
No pure black, no pure white. Every neutral carries a little indigo chroma (hue 276).

## Color (OKLCH, tokens in `src/styles.css`)

| Token | Value | Role |
|---|---|---|
| `ink-deep` / `ink` / `ink-raised` / `ink-high` | `0.125` / `0.165` / `0.215` / `0.265` L, chroma ~0.04, hue 276 | recesses, page, cards, hover |
| `line`, `line-soft` | `0.305` / `0.245` L | every border and hairline |
| `rune` | `oklch(0.81 0.125 228)` | the one accent: active nav, primary button, focus ring, "you" |
| `rune-mid`, `rune-deep`, `rune-wash` | | bars, borders, selected-row wash |
| `arcane` | `oklch(0.68 0.18 300)` | quiet second voice: scroll violet, mock badge, exact LP points |
| `bone` / `ash` / `dim` | `0.955` / `0.77` / `0.66` L | text: primary, secondary, tertiary. `dim` clears 4.5:1 on every surface including the washes (it was 0.585 and failed on all of them) |
| `win` / `loss` + washes | green 156 / red 22 | results, always with a text label too |
| `gold` | `oklch(0.84 0.125 88)` | peaks, S+ tier, top scores |
| `side-blue` / `side-red` | 245 / 14 | team identity, kept apart from win/loss |

## Type

- Display: **Bricolage Grotesque** (variable, width axis at 86, 78 for the masthead name), weights 700 to 800.
- UI text: Segoe UI Variable (Windows-native, crisp at 12 to 14 px on a second monitor).
- Kickers: 11 px, weight 600, uppercase, tracked +0.11em. Only for short labels (a stat name, a column head). A sentence is never set as a kicker.
- Small type has three roles, as tokens in `src/styles.css`: `text-micro` 11 px (badges, tags), `text-meta` 12 px (captions, secondary lines), `text-label` 13 px (controls, dense rows). Body is 14 px. Nothing is set below 11 px: the panel is read at arm's length next to a game.
- A section header is the title first, then one plain sentence (`note`) in `dim` that says what the block shows.
- `tabular-nums` on every number in a column. No monospace family.

## Layout and components

- Fixed rail (188 px) with the nav and a four-line status block; the page scrolls, the rail does not.
- The window has no native frame: the top 38 px of rail and header are the drag strip, with the three window
  buttons at the right end.
- Mastheads (Dashboard, Builds, Post-game) carry the champion splash behind a left-heavy scrim and a rule-separated
  stat band below. No hero-metric tile grid.
- Cards only where a card is the right affordance; tables use hairlines, 6 px row padding.
- Draft and Live are three fixed columns (your side, centre, their side) that scroll independently, so the header with
  the win bar never leaves the screen.
- Narrow windows (the minimum is 980 px, which is what snapping to half a 1920 screen gives): below 1500 px Live folds lanes and "you" into one scrolling column and keeps the timers column fixed; the lanes table moves KDA and CS under the champion so the gold lead and both sides stay visible. Below 1300 px Draft narrows its team columns and drops the ally spell icons. Below 1400 px the header disclaimers go. A card whose table still does not fit scrolls sideways; columns are never cut off.
- Table rows that open something are links for the keyboard too: one tab stop per table, Up / Down / Home / End between rows, Enter or Space to open.
- Radii: 4 px chips and icons, 8 px containers. Flat: no shadows except toasts and the champion search dropdown.

## Motion

One ambient motif: two slowly turning rune rings in the rail. Page entrance is a 420 ms rise (ease-out-expo).
The live pip blinks on a hard `steps(1)` cadence. Everything stops under `prefers-reduced-motion`.

## Bans

No gradient text, no glass cards, no side-stripe borders, no colour-only result signalling, no em dashes in interface copy.
