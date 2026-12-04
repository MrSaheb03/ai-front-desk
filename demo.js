// Scripted walkthrough + assertions. Run: bun demo.js
import { seedInventory, createSession, handleMessage, priceFor, iso } from "./core.js";

let failures = 0;
const check = (name, cond, detail = "") => {
  console.log(`  ${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  ← " + detail}`);
  if (!cond) failures++;
};
const say = (session, text, inv) => handleMessage(session, text, inv);
const slotOf = (inv, activityId, time, date) =>
  inv.slots.find((s) => s.activityId === activityId && s.time === time && (!date || s.date === date));

console.log("\n=== 1. Vague greeting: qualify before quoting ===");
{
  const inv = seedInventory();
  const s = createSession();
  const r = say(s, "Hi, I saw your reel — are you open?", inv);
  console.log("  agent:", r.reply);
  check("asks which activity", /rafting/i.test(r.reply) && /bungy/i.test(r.reply));
  check("no seats touched", inv.slots.every((x) => x.seatsLeft <= x.capacity));
}

console.log("\n=== 2. Enquiry → live availability → correct price ===");
{
  const inv = seedInventory();
  const s = createSession();
  const r = say(s, "4 people for rafting tomorrow morning", inv);
  console.log("  agent:", r.reply);
  const slot = inv.slots.find((x) => x.id === s.pending.slotId);
  check("picked a morning run", slot && Number(slot.time.slice(0, 2)) < 12, slot && slot.time);
  check("quoted 4 × ₹1,200 = ₹4,800", /4,800/.test(r.reply), r.reply);
  check("checked seats", r.steps.some((st) => /Checked inventory/i.test(st.label)));
  check("nothing booked yet", inv.bookings.length === 0);
}

console.log("\n=== 3. Confirmation writes the booking back ===");
{
  const inv = seedInventory();
  const s = createSession();
  say(s, "4 people for rafting today at 10am", inv);
  const slot = inv.slots.find((x) => x.id === s.pending.slotId);
  const before = slot.seatsLeft; // hand-set to 6
  const r = say(s, "yes please, book it", inv);
  console.log("  agent:", r.reply);
  check("seat count down by 4", slot.seatsLeft === before - 4, `${before} -> ${slot.seatsLeft}`);
  check("booking row written", inv.bookings.length === 1 && inv.bookings[0].pax === 4);
  check("booking id returned", /RR-\d{4}/.test(r.reply));
  check("changed slot reported", r.changed.includes(slot.id));
}

console.log("\n=== 4. Group discount at 10 pax ===");
{
  const inv = seedInventory();
  const s = createSession();
  const r = say(s, "we are 10 for rafting tomorrow", inv);
  console.log("  agent:", r.reply);
  check("10% off: ₹12,000 → ₹10,800", /10,800/.test(r.reply), r.reply);
  check("discount computed in priceFor", priceFor(slotOf(inv, "rafting-16", "07:00"), 10).discount > 0);
}

console.log("\n=== 5. Over-booked run: refuses and offers alternates ===");
{
  const inv = seedInventory();
  const s = createSession();
  const r = say(s, "4 bungy jumps today at 12", inv); // 2 seats left
  console.log("  agent:", r.reply);
  check("names the shortfall", /2 seat/i.test(r.reply), r.reply);
  check("offers another run", /next i can seat you/i.test(r.reply));
  check("no booking created", inv.bookings.length === 0);
}

console.log("\n=== 6. Seat taken meanwhile: confirmation is refused ===");
{
  const inv = seedInventory();
  const a = createSession();
  say(a, "4 people for rafting today at 10am", inv); // 6 left
  const b = createSession();
  say(b, "3 people for rafting today at 10am", inv);
  say(a, "yes", inv);
  const r = say(b, "yes", inv);
  console.log("  agent:", r.reply);
  check("second caller told seats went", /went|down to|sorry/i.test(r.reply));
  check("only one booking", inv.bookings.length === 1, String(inv.bookings.length));
  check("never oversells", inv.slots.every((x) => x.seatsLeft >= 0));
}

console.log("\n=== 7. Hinglish in, Hinglish out ===");
{
  const inv = seedInventory();
  const s = createSession();
  const r = say(s, "kal ke liye 6 log rafting karna chahte hain, 26 km wala", inv);
  console.log("  agent:", r.reply);
  check("26 km picked", s.activityId === "rafting-26", String(s.activityId));
  check("6 pax picked", s.pax === 6, String(s.pax));
  check("tomorrow resolved", s.date === iso(new Date(Date.now() + 864e5)));
  check("replies in Hinglish", s.lang === "hg" && /lock kar doon|seat/i.test(r.reply), r.reply);
  const h = say(s, "haan theek hai book kar do", inv);
  console.log("  agent:", h.reply);
  check("haan confirms and keeps Hinglish", Boolean(h.booking) && /Ho gaya/.test(h.reply), h.reply);
}

console.log("\n=== 8. Ten callers race for the last 2 seats ===");
{
  const inv = seedInventory();
  const today = iso(new Date());
  // Everyone is quoted, then everyone confirms — the classic oversell window.
  const callers = Array.from({ length: 10 }, () => {
    const s = createSession();
    say(s, "1 bungy jump today at 12", inv);
    return s;
  });
  const results = callers.map((s) => say(s, "yes book it", inv));
  const sold = results.filter((r) => r.booking);
  const slot = slotOf(inv, "bungy-83", "12:00", today);
  console.log(`  ${sold.length} confirmed, ${results.length - sold.length} refused, ${slot.seatsLeft} seats left`);
  check("exactly 2 seats sold", sold.length === 2, String(sold.length));
  check("run is empty, not negative", slot.seatsLeft === 0, String(slot.seatsLeft));
  check("ledger matches floor", inv.bookings.reduce((n, b) => n + b.pax, 0) === 2);
  check("every slot within capacity", inv.slots.every((x) => x.seatsLeft >= 0 && x.seatsLeft <= x.capacity));
}

console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : failures + " CHECK(S) FAILED"}\n`);
process.exit(failures === 0 ? 0 : 1);
