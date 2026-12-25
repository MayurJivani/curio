# Handoff: swarm/2026-12-25

Maintenance pass on branch `swarm/2026-12-25`. Nothing is merged or deployed.

## What changed

| Commit | Area | What |
|---|---|---|
| `1f79a6f` | Dependencies | Everything on latest (Vite 8, Vitest 5, TypeScript 7, Motion 15), Docker base `node:26-slim` (LTS). `npm audit`: 0 vulnerabilities. |
| `461c840` | Security | CSP and `nosniff`/referrer headers, seat tokens compared with `timingSafeEqual`, 10 wrong room codes per connection stop the lookups, a full house evicts the stalest room nobody is connected to, museum and name input checked harder (control and invisible characters stripped). |
| `f226573` | Bug | Equal final cash shares the win instead of crowning one museum. |
| `a67b9ad` | Bug | A dealer who closed the tab in the lobby held a chair forever. The host can now clear an away dealer's chair (lobby only, host only, never a connected dealer). |
| `d09492d` | Performance | The saleroom (with panels and results) and the Knock modem load on demand: the main bundle drops 12 kB gzip (now 140 kB). |
| `443ee7b` | UI | Phone player strip no longer clips "Choosing a lot" under the next paddle; `dust` secondary text darkened to `#6b6355` (4.5:1 on ivory and paper); the missing-room page has a way back. |
| `33008b0` | Feature | After the final results the host can call another sale with the same dealers (back to the lobby, fresh deck and art). |
| `c065559` | Content | Catalog grows by 72 works to 198 (was 126). A re-ingest keeps every work already catalogued, so live rooms never lose a card's image. New picks skip nudes and violent titles. `server/art/catalog.test.ts` checks for duplicate ids, images and title/artist pairs and enough works per artist deck. |

Checks at the end: `npx tsc --noEmit`, `npx vitest run` (59 tests), `npx vite build`, and `scripts/soak.ts` (3 full games with reconnects and duplicate requests) all pass.

## What failed and the fix

| Failed | Fix |
|---|---|
| The previous session was cut off before pushing; the branch existed only locally. | Pushed on resume. Every later commit was pushed on its own. |
| On a phone the player strip put the status beside the name, so "Choosing a lot" ran under the next player's paddle. | Status now sits under the name at every width, and strip items do not shrink. |
| The Met's API answered `HTTP 403` part way through every ingest run (bot wall). | The ingest already stops calling a provider after a 403. Vera Lattice stays at 22 works (Met gave none); the other four artists have 41 or more each, from AIC and Cleveland. |
| The first larger ingest dropped two works that were already in the catalog. | `ingest.ts` now seeds each artist with its existing works first. |
| The first larger ingest added two nude studies and "Ten Assassinations for a Penny". | `BAD_TITLE` also skips `nude`, `assassination(s)` and `starving`. One older "Male Nude" was already in the catalog and stays. |

## Left for the owner

- Review and merge `swarm/2026-12-25`, then deploy as usual. No server, Caddy or Coolify change is needed.
- Room-code guessing is limited per connection (`server/index.ts`, `shortcut:` comment). Behind Caddy every client looks like `127.0.0.1`, so a per-IP limit would lock out every player at once. Keying on the real client IP needs a decision on trusting `CF-Connecting-IP` / `X-Forwarded-For` (a `TRUST_PROXY` setting).
- Club sign-in sessions live in memory (`server/club.ts`, `shortcut:` comment) and are lost on restart; the name stays in localStorage, so it only matters if that becomes annoying.
- The older catalog work titled "Male Nude" is still there; drop it from `catalog.json` if the game should be strictly family-friendly.
- Worth adding to `~/Projects/FRC/GUIDELINES.md` traps (this pass only touched Curio): "The Met collection API returns 403 after a few hundred requests in a row; ingest scripts must keep what they already have."

## Next session prompt

> Continue Curio on a new branch from `main` after `swarm/2026-12-25` is merged. Read HANDOFF.md and DESIGN.md first. Ideas in order: let a removed or rematched dealer's phone fall back to the join form without a reload (`src/net.ts` replays `resume` on reconnect but ignores a failure); re-run `npm run ingest` on another day to top Vera Lattice up from the Met once its 403 lifts; decide on `TRUST_PROXY` for an IP-keyed room-code limit. Keep tests green (`npx vitest run`, `npx tsc --noEmit`, `npx vite build`, `npx tsx scripts/soak.ts http://localhost:<port> 3`). Do not deploy.
