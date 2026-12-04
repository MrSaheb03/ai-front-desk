// AI front desk prototype — core logic.
// The language layer is a deterministic stand-in for the voice/LLM stack (see README).
// Availability, pricing and the inventory write-back are real logic.

import fs from "node:fs";
import path from "node:path";

const DIR = import.meta.dir;
const STATE_FILE = path.join(DIR, "inventory.live.json");

export const OPERATOR = {
  name: "River Rocks Adventure",
  city: "Rishikesh",
  line: "+91 85118 38237",
  hours: "6:30 AM – 8:00 PM",
};

export const ACTIVITIES = [
  { id: "rafting-16", name: "Rafting · 16 km", detail: "Shivpuri → NIM Beach · Grade III", price: 1200 },
  { id: "rafting-26", name: "Rafting · 26 km", detail: "Marine Drive → Shivpuri · Grade III+", price: 1800 },
  { id: "bungy-83", name: "Bungy · 83 m", detail: "Mohan Chatti jump platform", price: 3500 },
];

// Departures per activity per day: [time, capacity].
const RUNS = {
  "rafting-16": [["07:00", 16], ["10:00", 24], ["14:00", 24]],
  "rafting-26": [["08:30", 12]],
  "bungy-83": [["09:00", 10], ["12:00", 10], ["15:00", 8]],
};

const DAYS = 5;

// Hand-set starting stock for today, so the demo always has a near-full run to sell against.
const TODAY_LEFT = { "rafting-16|10:00": 6, "bungy-83|12:00": 2 };

const GROUP_FROM = 10;
const GROUP_RATE = 0.1;
const TOKEN_RATE = 0.1;

const pad = (n) => String(n).padStart(2, "0");
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const money = (n) => "₹" + Number(n).toLocaleString("en-IN");
const addDays = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const hourOf = (time) => Number(time.slice(0, 2));
const tokenFor = (total) => Math.round(total * TOKEN_RATE);

/* ---------------------------- inventory ---------------------------- */

export function seedInventory(now = new Date()) {
  const base = new Date(now);
  base.setHours(0, 0, 0, 0);
  const slots = [];
  for (let d = 0; d < DAYS; d++) {
    const date = iso(addDays(base, d));
    for (const activity of ACTIVITIES) {
      RUNS[activity.id].forEach(([time, capacity], i) => {
        const key = `${activity.id}|${time}`;
        const left =
          d === 0 && TODAY_LEFT[key] != null
            ? TODAY_LEFT[key]
            : Math.max(1, capacity - ((d * 5 + i * 3) % capacity));
        slots.push({
          id: `${date}-${activity.id}-${time.replace(":", "")}`,
          activityId: activity.id,
          date,
          time,
          capacity,
          seatsLeft: left,
          price: activity.price,
        });
      });
    }
  }
  return { operator: OPERATOR, seededAt: new Date().toISOString(), activities: ACTIVITIES, slots, bookings: [] };
}

export function loadInventory(now = new Date()) {
  if (fs.existsSync(STATE_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    } catch {
      /* corrupt file — reseed below */
    }
  }
  const inv = seedInventory(now);
  saveInventory(inv);
  return inv;
}

export function saveInventory(inv) {
  const tmp = STATE_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(inv, null, 2));
  fs.renameSync(tmp, STATE_FILE); // atomic: never a half-written ledger
}

export function resetInventory(now = new Date()) {
  const inv = seedInventory(now);
  saveInventory(inv);
  return inv;
}

export function publicState(inv) {
  return {
    operator: inv.operator,
    greeting: S.hg.greeting,
    activities: inv.activities,
    dates: [...new Set(inv.slots.map((s) => s.date))].sort(),
    slots: inv.slots,
    bookings: inv.bookings.slice().reverse(),
  };
}

/* ------------------------ language layer ------------------------ */
// Deterministic stand-in for the LLM/voice stack. Understands English and Hinglish
// ("kal ke liye 6 log rafting karna chahte hain") and replies in the caller's language.

const WEEKDAYS = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tues: 2, tue: 2,
  wednesday: 3, wed: 3, thursday: 4, thurs: 4, thu: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
};

// Words that only show up in Hinglish, not in ordinary English.
const HINGLISH =
  /\b(aaj|kal|parso|subah|dopahar|shaam|baje|bajey|log|logo|logon|bande|jan|admi|aadmi|hum|humko|hume|mujhe|chahiye|karna|karni|jaana|jana|nahi|nahin|haan|han|theek|thik|chalega|kitne|kitna|kitni|batao|bataiye|kardo|kijiye|paisa|kimat|yaar|bhai|wala|wali|liye|abhi|gaya|ho gaya|chal)\b/;

const ENGLISH =
  /\b(the|a|an|is|are|was|we|i|you|please|hello|hi|yes|no|book|people|person|tomorrow|today|morning|afternoon|evening|thanks|thank|for|can|could|want|need|around|at)\b/;

function langOf(text, current) {
  const t = " " + text.toLowerCase() + " ";
  if (HINGLISH.test(t)) return "hg";
  if (ENGLISH.test(t)) return "en";
  return current || "en";
}

const seatWord = (n) => (n === 1 ? "seat" : "seats");

const S = {
  en: {
    greeting: `River Rocks Adventure, namaste. We run rafting (16 km ${money(1200)} / 26 km ${money(1800)}) and bungy at 83 m (${money(3500)}). Which one, and how many of you?`,
    askPax: (act) => `${act}, good choice. How many people are coming?`,
    askDate: (a) => `For ${a.pax} on ${a.act} I have ${a.list}. Which day suits you?`,
    noDates: (a) => `I have no ${a.act} run with ${a.pax} seats free in the next ${DAYS} days. Let me have the owner call you.`,
    quote: (a) =>
      `${a.act}, ${a.date} — ${a.time}. ${a.pax} ${seatWord(a.pax)} at ${money(a.unit)}` +
      (a.discount ? `, less ${money(a.discount)} group discount` : "") +
      ` comes to ${money(a.total)}. ${a.left} of ${a.cap} seats left on that run. Shall I lock ${a.pax} ${seatWord(a.pax)}?`,
    leadTime: (a) => `The ${a.time} run on ${a.date} has ${a.left} seat${a.left === 1 ? "" : "s"} left and you need ${a.pax}.`,
    leadDay: (a) => `That day is tight — the biggest block left on ${a.act} is ${a.max} seat${a.max === 1 ? "" : "s"}, and you need ${a.pax}.`,
    soldOut: (a) => `${a.lead} ${a.alts}`,
    altList: (a) => `Next I can seat you: ${a.list}. Want one of those?`,
    noAlt: `Let me have the owner call you about a private run.`,
    confirm: (a) =>
      `Done — ${a.id}. ${a.pax} ${seatWord(a.pax)} on ${a.act}, ${a.date} at ${a.time}, ${money(a.total)}. ` +
      `I've taken ${a.pax === 1 ? "it" : "them"} off the board (${a.left} of ${a.cap} left) and logged the booking. ` +
      `Report at the counter 30 minutes early with the token.`,
    goneAtConfirm: (a) => `Sorry — those seats went in the last few minutes. That run is down to ${a.left}. ${a.alts}`,
    declined: `No problem. Nothing has been blocked. I'm here till ${OPERATOR.hours} — tell me another day or activity and I'll check seats again.`,
    slotGone: `That run is no longer on the board. Tell me the activity and day again and I'll re-check.`,
    low: (n) => ` That run is nearly full — ${n} left.`,
  },
  hg: {
    greeting: `River Rocks Adventure, namaste. Rafting (16 km ${money(1200)} / 26 km ${money(1800)}) aur bungy 83 m (${money(3500)}) — bataiye kaunsa, aur kitne log?`,
    askPax: (act) => `${act}, badhiya choice. Kitne log aa rahe hain?`,
    askDate: (a) => `${a.pax} logon ke liye ${a.act} par ${a.list}. Kaunsa din theek rahega?`,
    noDates: (a) => `Agle ${DAYS} din mein ${a.act} par ${a.pax} seat kahin nahi hai. Owner ko bol deta hoon, aapko call karenge.`,
    quote: (a) =>
      `${a.act}, ${a.date} — ${a.time}. ${a.pax} seat ${money(a.unit)} par` +
      (a.discount ? `, ${money(a.discount)} group discount hata ke` : "") +
      ` kul ${money(a.total)}. Us run par ${a.left} of ${a.cap} seat bache hain. ${a.pax} seat lock kar doon?`,
    leadTime: (a) => `${a.date} ke ${a.time} run mein sirf ${a.left} seat bache hain, aur aapko ${a.pax} chahiye.`,
    leadDay: (a) => `Us din tight hai — ${a.act} par sabse badi block ${a.max} seat ki hai, aur aapko ${a.pax} chahiye.`,
    soldOut: (a) => `${a.lead} ${a.alts}`,
    altList: (a) => `Aage main aapko seat de sakta hoon: ${a.list}. Inmein se koi le lein?`,
    noAlt: `Owner ko bol deta hoon, private run ke liye aapko call karenge.`,
    confirm: (a) =>
      `Ho gaya — ${a.id}. ${a.act}, ${a.date} ${a.time}, ${a.pax} seat, ${money(a.total)}. ` +
      `Board se seat hata di (${a.left} of ${a.cap} bache) aur booking likh li. ` +
      `Counter par 30 minute pehle aaiye, token ke saath.`,
    goneAtConfirm: (a) => `Sorry — woh seats abhi nikal gaye, us run par ${a.left} hi bache hain. ${a.alts}`,
    declined: `Koi baat nahi, kuch block nahi hua. Main ${OPERATOR.hours} tak yahin hoon — doosra din ya activity bataiye, seats check kar leta hoon.`,
    slotGone: `Woh run ab board par nahi hai. Activity aur din dobara bataiye, main phir check karta hoon.`,
    low: (n) => ` Us run par bas ${n} seat bachi hai.`,
  },
};

/* ------------------------------ parsing ------------------------------ */

export function parseEnquiry(text, now = new Date()) {
  const t = " " + String(text || "").toLowerCase() + " ";
  const out = { activityId: null, pax: null, date: null, hourPref: null };

  if (/\b(26\s*km|marine drive|long raft)\b/.test(t)) out.activityId = "rafting-26";
  else if (/\b(bungy|bungee|jump|mohan chatti)\b/.test(t)) out.activityId = "bungy-83";
  else if (/\b(raft\w*|shivpuri|rapids)\b/.test(t)) out.activityId = "rafting-16";

  let m;
  if (/\b(today|aaj)\b/.test(t)) out.date = iso(now);
  else if (/\b(tomorrow|tomorow|tommorow|tmrw|kal)\b/.test(t)) out.date = iso(addDays(now, 1));
  else if (/\b(day after|parso)\b/.test(t)) out.date = iso(addDays(now, 2));
  else if ((m = t.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/))) out.date = `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  else if ((m = t.match(/\b(sunday|sun|monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thu|friday|fri|saturday|sat)\b/))) {
    out.date = iso(addDays(now, (WEEKDAYS[m[1]] - now.getDay() + 7) % 7));
  }

  if ((m = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/))) {
    out.hourPref = (Number(m[1]) % 12) + (m[3] === "pm" ? 12 : 0);
  } else if ((m = t.match(/\b(\d{1,2}):(\d{2})\b/))) {
    out.hourPref = Number(m[1]);
  } else if ((m = t.match(/\b(\d{1,2})\s*(?:baje|bajey|o'?clock)\b/))) {
    let h = Number(m[1]) % 12;
    if (Number(m[1]) === 12 || /(shaam|evening|dopahar|afternoon)/.test(t)) h += 12;
    out.hourPref = h === 0 ? 12 : h;
  } else if ((m = t.match(/\b(?:at|around|by)\s+(\d{1,2})\b(?!\s*(?:km|people|pax|log|seats?|tickets?))/))) {
    out.hourPref = Number(m[1]);
  } else if (/\b(subah|morning|early)\b/.test(t)) out.hourPref = 8;
  else if (/\b(dopahar|afternoon|noon)\b/.test(t)) out.hourPref = 13;
  else if (/\b(shaam|evening|late)\b/.test(t)) out.hourPref = 16;

  const paxPatterns = [
    /(\d{1,3})\s*(?:pax|people|persons?|adults?|guests?|of us|log|logo|logon|bande|jan|members?|friends|tickets?|seats?|jumps?)/,
    /(\d{1,3})\s*(?:bungy|bungee|rafting|raft|jumps?)\b/,
    /(?:for|group of|we are|we're|hum)\s*(\d{1,3})\b/,
  ];
  for (const re of paxPatterns) {
    const hit = t.match(re);
    if (hit) {
      out.pax = Number(hit[1]);
      break;
    }
  }
  if (out.pax == null && /\b(just me|solo|alone|only me|akela)\b/.test(t)) out.pax = 1;
  if (out.pax != null && (out.pax < 1 || out.pax > 60)) out.pax = null;

  return out;
}

const isYes = (t) =>
  /\b(yes|yeah|yep|yup|ok|okay|sure|confirm|confirmed|book|booked|it|lock|done|proceed|haan|han|theek|thik|chalega|kardo|kijiye|kar do)\b/.test(t);
const isNo = (t) => /\b(no|nope|nah|nahi|nahin|cancel|stop|wait|rehne do)\b/.test(t);

const timeLabel = (time) => {
  const h = hourOf(time);
  return `${h % 12 === 0 ? 12 : h % 12}:${time.slice(3)} ${h >= 12 ? "PM" : "AM"}`;
};
const dateLabel = (date) =>
  new Date(date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

export function priceFor(slot, pax) {
  const gross = slot.price * pax;
  const discount = pax >= GROUP_FROM ? Math.round(gross * GROUP_RATE) : 0;
  return { unit: slot.price, gross, discount, total: gross - discount };
}

/* --------------------------- availability --------------------------- */

// Other departures of the same activity that can seat the party: same day first, then soonest.
function alternates(inv, activityId, pax, excludeId, date) {
  return inv.slots
    .filter((s) => s.activityId === activityId && s.seatsLeft >= pax && s.id !== excludeId)
    .sort((a, b) => Number(b.date === date) - Number(a.date === date) || (a.date + a.time).localeCompare(b.date + b.time))
    .slice(0, 2);
}

function nextOpen(inv, activityId, pax, limit) {
  const seen = new Set();
  const hits = [];
  for (const s of [...inv.slots].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))) {
    if (s.activityId !== activityId || s.seatsLeft < pax || seen.has(s.date)) continue;
    seen.add(s.date);
    hits.push(s);
    if (hits.length >= limit) break;
  }
  return hits;
}

/* ----------------------------- the desk ----------------------------- */

export function createSession() {
  return { activityId: null, pax: null, date: null, hourPref: null, lang: null, pending: null };
}

export function handleMessage(session, text, inv, now = new Date()) {
  const steps = [];
  const raw = String(text || "").trim();
  const t = " " + raw.toLowerCase() + " ";
  session.lang = langOf(raw, session.lang);
  const say = S[session.lang];

  if (session.pending) {
    if (isNo(t)) {
      steps.push({ label: "Heard", detail: "Caller declined the quote — nothing held, nothing written." });
      session.pending = null;
      return { session, reply: say.declined, steps, changed: [] };
    }
    if (isYes(t)) return confirmBooking(session, inv, steps, now);
  }

  const parsed = parseEnquiry(raw, now);
  if (parsed.activityId) session.activityId = parsed.activityId;
  if (parsed.pax != null) session.pax = parsed.pax;
  if (parsed.date) session.date = parsed.date;
  if (parsed.hourPref != null) session.hourPref = parsed.hourPref;

  const activity = inv.activities.find((a) => a.id === session.activityId);
  if (!activity) {
    steps.push({ label: "Heard", detail: `No activity identified in “${raw}”.` });
    session.pending = null;
    return { session, reply: say.greeting, steps, changed: [] };
  }

  if (session.pax == null) {
    steps.push({ label: "Heard", detail: `${activity.name} — no group size yet.` });
    session.pending = null;
    return { session, reply: say.askPax(activity.name), steps, changed: [] };
  }

  if (session.date == null) {
    const open = nextOpen(inv, activity.id, session.pax, 2);
    const list = open.map((s) => `${dateLabel(s.date)} at ${timeLabel(s.time)} (${s.seatsLeft} seats)`).join(" or ");
    steps.push({ label: "Heard", detail: `${activity.name}, ${session.pax} pax — no day yet.` });
    steps.push({
      label: "Checked inventory",
      detail: open.length ? `Next runs with ${session.pax}+ seats: ${list}.` : `No run with ${session.pax} seats in the next ${DAYS} days.`,
      tone: open.length ? "" : "warn",
    });
    session.pending = null;
    return { session, reply: open.length ? say.askDate({ pax: session.pax, act: activity.name, list }) : say.noDates({ pax: session.pax, act: activity.name }), steps, changed: [] };
  }

  const runs = inv.slots
    .filter((s) => s.activityId === activity.id && s.date === session.date)
    .sort((a, b) => a.time.localeCompare(b.time));

  // A named time is honoured, never swapped for a quieter run.
  let requested = null;
  let slot = null;
  if (session.hourPref != null && runs.length) {
    requested = runs.reduce((a, b) =>
      Math.abs(hourOf(b.time) - session.hourPref) < Math.abs(hourOf(a.time) - session.hourPref) ? b : a
    );
    if (requested.seatsLeft >= session.pax) slot = requested;
  } else {
    slot = runs.find((s) => s.seatsLeft >= session.pax) || null;
  }

  steps.push({
    label: "Heard",
    detail: `${activity.name} · ${session.pax} pax · ${dateLabel(session.date)}${session.hourPref != null ? ` · around ${session.hourPref}:00` : ""}`,
  });

  if (!slot) {
    const max = runs.reduce((m, s) => Math.max(m, s.seatsLeft), 0);
    const alts = alternates(inv, activity.id, session.pax, requested ? requested.id : null, session.date);
    steps.push({
      label: "Checked inventory",
      detail: requested
        ? `${timeLabel(requested.time)} has ${requested.seatsLeft} of ${requested.capacity} left — cannot seat ${session.pax}.`
        : `Biggest block on ${dateLabel(session.date)} is ${max} seats — cannot seat ${session.pax}.`,
      tone: "warn",
    });
    session.pending = null;
    const lead = requested
      ? say.leadTime({ time: timeLabel(requested.time), date: dateLabel(requested.date), left: requested.seatsLeft, pax: session.pax })
      : say.leadDay({ date: dateLabel(session.date), act: activity.name, max, pax: session.pax });
    const altsText = alts.length
      ? say.altList({ list: alts.map((s) => `${dateLabel(s.date)} ${timeLabel(s.time)} (${s.seatsLeft} seats)`).join("; ") })
      : say.noAlt;
    return { session, reply: say.soldOut({ lead, alts: altsText }), steps, changed: [] };
  }

  const price = priceFor(slot, session.pax);
  steps.push({ label: "Checked inventory", detail: `${timeLabel(slot.time)} has ${slot.seatsLeft} of ${slot.capacity} seats left.` });
  steps.push({
    label: "Priced",
    detail:
      `${money(price.unit)} × ${session.pax} = ${money(price.gross)}` +
      (price.discount ? ` − group discount ${money(price.discount)} = ${money(price.total)}` : "") +
      `. Token to hold: ${money(tokenFor(price.total))}.`,
  });

  session.pending = { slotId: slot.id, pax: session.pax };
  return {
    session,
    reply: say.quote({
      act: activity.name,
      date: dateLabel(slot.date),
      time: timeLabel(slot.time),
      pax: session.pax,
      unit: price.unit,
      discount: price.discount,
      total: price.total,
      left: slot.seatsLeft,
      cap: slot.capacity,
    }),
    steps,
    changed: [],
    quote: { slot, pax: session.pax, price },
  };
}

// The one place seats come off the shelf. Re-checks stock under the same call that
// writes, so a quote that went stale can never be confirmed into a negative balance.
function takeSeats(slot, pax) {
  if (!slot || slot.seatsLeft < pax) return false;
  slot.seatsLeft -= pax;
  return true;
}

function confirmBooking(session, inv, steps, now) {
  const say = S[session.lang];
  const { slotId, pax } = session.pending;
  const slot = inv.slots.find((s) => s.id === slotId);
  const activity = slot ? inv.activities.find((a) => a.id === slot.activityId) : null;

  if (!slot || !activity) {
    session.pending = null;
    return { session, reply: say.slotGone, steps, changed: [] };
  }

  if (!takeSeats(slot, pax)) {
    steps.push({
      label: "Checked inventory",
      detail: `Seats moved while we were talking: ${slot.seatsLeft} left, caller needs ${pax}.`,
      tone: "warn",
    });
    session.pending = null;
    const alts = alternates(inv, activity.id, pax, slot.id, slot.date);
    const altsText = alts.length
      ? say.altList({ list: alts.map((s) => `${dateLabel(s.date)} ${timeLabel(s.time)} (${s.seatsLeft} seats)`).join("; ") })
      : say.noAlt;
    return { session, reply: say.goneAtConfirm({ left: slot.seatsLeft, alts: altsText }), steps, changed: [] };
  }

  const price = priceFor(slot, pax);
  const booking = {
    id: "RR-" + (1001 + inv.bookings.length),
    activityId: activity.id,
    activityName: activity.name,
    slotId: slot.id,
    date: slot.date,
    time: slot.time,
    pax,
    unit: price.unit,
    discount: price.discount,
    total: price.total,
    token: tokenFor(price.total),
    channel: "AI front desk · inbound call",
    status: "confirmed",
    createdAt: new Date(now).toISOString(),
  };
  inv.bookings.push(booking);

  const before = slot.seatsLeft + pax;
  steps.push({ label: "Wrote booking", detail: `${booking.id} · ${activity.name} · ${dateLabel(slot.date)} ${timeLabel(slot.time)} · ${pax} pax · ${money(price.total)}` });
  steps.push({ label: "Inventory updated", detail: `Seats on the ${timeLabel(slot.time)} run: ${before} → ${slot.seatsLeft} of ${slot.capacity}. Off the shelf.` });

  session.pending = null;
  session.activityId = null;
  session.pax = null;
  session.date = null;
  session.hourPref = null;

  const lowStock = slot.seatsLeft <= 2 ? say.low(slot.seatsLeft) : "";
  return {
    session,
    reply:
      say.confirm({
        id: booking.id,
        pax,
        act: activity.name,
        date: dateLabel(slot.date),
        time: timeLabel(slot.time),
        total: price.total,
        left: slot.seatsLeft,
        cap: slot.capacity,
      }) + lowStock,
    steps,
    changed: [slot.id],
    booking,
  };
}
