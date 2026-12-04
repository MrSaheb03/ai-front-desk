# AI front desk — talk → seat in one step

A small working prototype of a phone front desk for a Rishikesh adventure operator.
A caller asks for a run; the desk checks live seat inventory, quotes the real price with
group discount and token, and on a yes it writes the booking back so the seat comes off
the shelf.

Built for a single operator demo: one page, no build step, no dependencies, no keys.

## Run it

```bash
cd prototype      # (repo root, if you cloned this repo directly)
bun run dev       # http://127.0.0.1:4787
bun run check     # 27 assertions, exits 1 on failure
```

If port 4787 is taken: `PORT=4901 bun run dev`.
Any runtime with `Bun.serve` works; the code is plain ESM JS (no TypeScript, no npm install).

## The 60-second demo

1. `4 people for rafting tomorrow morning` → live seats, ₹1,200 × 4, quote.
2. `yes please, book it` → booking id, seats 24 → 20, row appears under **Bookings written back**.
3. `4 bungy jumps today at 12` → today's 12:00 jump has 2 seats left, so it refuses and offers
   the runs that *can* take 4.
4. `kal ke liye 6 log rafting karna chahte hain, 26 km wala` → same flow in Hinglish, answered in Hinglish.
5. **Reset demo** puts the board back.

`2 bungy jumps today at 12` and the 10:00 rafting run (6 seats) are hand-set low so low-stock
behaviour is always visible on the first click.

## Why it cannot oversell

- Seats come off the shelf in exactly one place: `takeSeats()` in `core.js`. It re-checks
  `seatsLeft >= pax` and decrements in the same call — there is no
  "check here, write later" window inside the process.
- A quote holds nothing. Confirmation re-reads the slot and re-runs that same guard, so a
  quote that went stale while the caller was talking is refused with the new count and
  alternates instead of being written.
- The guard is a floor, not a clamp: it refuses rather than writing a negative balance.
  `demo.js` scenario 8 quotes ten callers for the last 2 seats and confirms all ten —
  exactly 2 bookings land, the run ends at 0, no slot ever goes negative.
- The ledger file is written atomically (`tmp` + rename), so a crash cannot leave half a booking.
- Single process, in-memory state: two server instances pointed at the same
  `inventory.live.json` are **not** safe. A real deployment moves `takeSeats()` into one
  database transaction (`UPDATE ... WHERE seats_left >= ?`).

## What is real vs mocked

| Real | Mocked |
| --- | --- |
| Seat counts, capacity, per-run pricing, group discount, token | The inventory source — a JSON ledger (`inventory.live.json`) instead of OkGhumo |
| Availability check, alternates, write-back, oversell guard | The customer and the phone line — you type what the caller says |
| Language detection and Hinglish replies | The language model — `parseEnquiry()` is a hand-written parser standing in for it |
| | Payment — the token link is printed, not sent |

Reading `parseEnquiry()` as a stand-in is the point: it shows exactly which slots the voice
model would have to fill (activity, party size, day, time) and what the desk must never guess.

## Files

```
core.js              inventory seed + ledger, parser, pricing, availability, booking write-back
server.js            Bun HTTP server: /api/state, /api/message, /api/reset, static page
public/index.html    one page: call transcript with "what it did" trace, live board, bookings
demo.js              scripted walkthrough + assertions (bun run check)
inventory.live.json  generated at first boot; delete it to reseed
```

## Language layer

Understands, in English and Hinglish: activity (16/26 km, bungy, "jump"), party size
(`4 people`, `6 log`, `2 bande`, `hum 4`), day (`today`, `tomorrow`, `kal`, `parso`,
weekday, ISO date) and time (`10am`, `10:00`, `10 baje`, `at 12`, `morning`, `subah`,
`shaam`). A time the caller names is honoured — the desk never quietly moves them to a
quieter run; if that run is short it says so and offers what is open.
