// Renders a Digest to an email-safe HTML document (inline styles, 600px, no
// external CSS/JS) and a plain-text fallback. Matches the app's "Garden Morning
// Light" palette — light/airy, forest-green ink, teal hero, warm terracotta, NO
// alarm red. Information architecture, top to bottom: a scannable ROUNDUP of
// what's new, then THE MONEY (value + plan odds + upside), THE MARKET & MONTHS
// AHEAD (a synthesis), WHERE YOU ARE (one consolidated life/career block), and a
// THOUGHT FOR THE DAY. Each theme lives in exactly one section, so nothing
// repeats across the email.

import { usd, type Digest } from "@/lib/digest/buildDigest";
import { inWeeks, type BriefMonth, type BriefWeek, type DigestMetric, type WindDownBrief } from "@/lib/windDown/brief";

// ── Palette (mirrors config/colors.ts) ──────────────────────────────────────
const BG = "#fbfdfd", HEADER = "#f5faf8", CARD = "#ffffff";
const INK = "#1a2e25", INK_MID = "#3d5e52", INK_SOFT = "#6a8e82", INK_FAINT = "#a7c4bc";
const BORDER = "#e7eeeb";
const TEAL = "#3a9e87", TEAL_DK = "#2a7a68", TEAL_WASH = "#e2f2ee";
const WARM = "#c4784e", WARM_WASH = "#fdf3ec";
const UP = TEAL_DK, DOWN = WARM; // warm, never red

const SANS = "ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SERIF = "'Iowan Old Style','Palatino Linotype',Palatino,Georgia,'Times New Roman',serif";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pct = (f: number) => `${f >= 0 ? "+" : "−"}${(Math.abs(f) * 100).toFixed(1)}%`;

function moveLine(d: Digest): { text: string; color: string } {
  const { dayChange, dayChangePct } = d.portfolio;
  if (dayChange == null || dayChangePct == null) return { text: "market move unavailable today", color: INK_SOFT };
  const up = dayChange >= 0;
  return { text: `${up ? "▲" : "▼"} ${usd(dayChange)} (${pct(dayChangePct)}) today`, color: up ? UP : DOWN };
}

const kicker = (t: string) =>
  `<div style="font:700 11px/1 ${SANS};letter-spacing:.14em;text-transform:uppercase;color:${TEAL_DK}">${esc(t)}</div>`;

const PROPER_FIRST_WORDS = new Set([
  "I", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
  "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "Christmas", "Thanksgiving", "Halloween",
]);
/** "Ryan, " + lede, with the lede's first word lowercased so it reads as one
 *  sentence ("Ryan, another winter morning…"). Proper nouns keep their capital:
 *  "I", months/days/holidays, acronyms ("S&P"), the reader's own name, kids'
 *  names, and any word the lede capitalises again mid-sentence. */
export function addressLede(name: string | null, lede: string, properNames: string[] = []): string {
  if (!name) return lede;
  const text = lede.trimStart();
  if (new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) return text; // already addressed
  const m = /^([A-Za-z][\w'’&-]*)/.exec(text);
  if (!m) return `${name}, ${text}`;
  const word = m[1];
  const bare = word.replace(/['’]s$/, "");
  const keep =
    !/^[A-Z][a-z]/.test(word) ||                       // acronym, lowercase already, or single letter
    PROPER_FIRST_WORDS.has(bare) || bare.startsWith("I'") || bare.startsWith("I’") ||
    properNames.some((n) => n && n.toLowerCase() === bare.toLowerCase()) ||
    new RegExp(`[^.!?]\\s${bare}\\b`).test(text.slice(word.length)); // capitalised again mid-sentence → proper noun
  return `${name}, ${keep ? text : word[0].toLowerCase() + text.slice(1)}`;
}
const ledeNames = (d: Digest) => (d.windDown?.kids ?? []).map((k) => k.name);

const bullets = (items: string[]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">` +
  items.map((i) => `
    <tr>
      <td width="16" valign="top" style="font:400 14px/1.6 ${SANS};color:${TEAL}">•</td>
      <td style="font:400 14px/1.6 ${SANS};color:${INK_MID};padding-bottom:7px">${i}</td>
    </tr>`).join("") + `</table>`;

const sectionPad = "padding:0 32px";
// Every table-level chunk MUST be a <tr> — stray divs between rows get reparented
// out of the table by email/browser renderers (which scrambles the order).
const row = (inner: string, pad = sectionPad) => `<tr><td style="${pad}">${inner}</td></tr>`;
const ruleRow = `<tr><td style="${sectionPad}"><div style="height:1px;background:${BORDER};margin:24px 0"></div></td></tr>`;

// ── Email-safe mini-charts ───────────────────────────────────────────────────
// Built from <table> cells with bgcolor — NO SVG, canvas, JS, or data: URIs (all
// stripped/blocked by Gmail and/or Outlook). These render natively in every client
// and degrade to plain colored bars where border-radius isn't supported.

/** A horizontal meter filled to pct% of a track (a magnitude toward a target). */
function meterBar(pctFilled: number, fill: string, track = BORDER): string {
  const p = Math.max(0, Math.min(100, Math.round(pctFilled)));
  const cell = (w: number, bg: string) =>
    w <= 0 ? "" : `<td width="${w}%" bgcolor="${bg}" style="width:${w}%;background:${bg};height:12px;line-height:12px;font-size:0;mso-line-height-rule:exactly">&nbsp;</td>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:6px;overflow:hidden;border-collapse:separate"><tr>${cell(p, fill)}${cell(100 - p, track)}</tr></table>`;
}

/** A two-segment "parts of a whole" bar with a 2px surface gap between fills. */
function splitBar(leftPct: number, leftColor: string, rightColor: string, gap = CARD): string {
  const l = Math.max(0, Math.min(100, Math.round(leftPct)));
  const r = 100 - l;
  const seg = (w: number, bg: string) =>
    w <= 0 ? "" : `<td width="${w}%" bgcolor="${bg}" style="width:${w}%;background:${bg};height:10px;line-height:10px;font-size:0;mso-line-height-rule:exactly">&nbsp;</td>`;
  const sep = `<td width="2" bgcolor="${gap}" style="width:2px;background:${gap};font-size:0;line-height:0">&nbsp;</td>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:5px;overflow:hidden"><tr>${seg(l, leftColor)}${l > 0 && r > 0 ? sep : ""}${seg(r, rightColor)}</tr></table>`;
}

/** A small inline legend swatch + label (secondary encoding so bars are never color-alone). */
const swatch = (c: string, label: string) =>
  `<span style="white-space:nowrap"><span style="display:inline-block;width:9px;height:9px;background:${c};border-radius:2px;vertical-align:middle">&nbsp;</span> <span style="font:400 12px/1.4 ${SANS};color:${INK_MID};vertical-align:middle">${esc(label)}</span></span>`;

/** Diverging per-holding day-move bars: a center axis, warm left for down, teal
 *  right for up — today's change made visual, each row signed and labeled. */
function moversChart(movers: { symbol: string; changePct: number }[]): string {
  const top = movers.slice(0, 4);
  if (!top.length) return "";
  const maxAbs = Math.max(0.005, ...top.map((m) => Math.abs(m.changePct)));
  const halfBar = (w: number, bg: string, align: "left" | "right") => {
    const ww = Math.max(3, Math.min(100, Math.round(w)));
    const fill = `<td width="${ww}%" bgcolor="${bg}" style="width:${ww}%;background:${bg};height:9px;line-height:9px;font-size:0;mso-line-height-rule:exactly">&nbsp;</td>`;
    const pad = `<td style="font-size:0;line-height:0">&nbsp;</td>`;
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${align === "right" ? pad + fill : fill + pad}</tr></table>`;
  };
  const rows = top.map((m) => {
    const up = m.changePct >= 0;
    const w = (Math.abs(m.changePct) / maxAbs) * 100;
    const label = `${up ? "+" : "−"}${(Math.abs(m.changePct) * 100).toFixed(1)}%`;
    return `<tr>
      <td width="60" style="font:600 12px/1.3 ${SANS};color:${INK_MID};padding:4px 10px 4px 0;white-space:nowrap">${esc(m.symbol)}</td>
      <td width="50%" style="padding:4px 0;border-right:1px solid ${INK_FAINT}">${up ? "" : halfBar(w, DOWN, "right")}</td>
      <td width="50%" style="padding:4px 0">${up ? halfBar(w, UP, "left") : ""}</td>
      <td width="52" align="right" style="font:600 12px/1.3 ${SANS};color:${up ? UP : DOWN};padding:4px 0 4px 10px;white-space:nowrap">${esc(label)}</td>
    </tr>`;
  });
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.join("")}</table>`;
}

// The week's overall feel, from the Wind-Down Studio grading (email palette: warm, never red).
const ENERGY_WORD: Record<string, string> = { protected: "protected", coast: "low-friction coast", flow: "engaged flow", friction: "friction-heavy" };
const ENERGY_COLOR: Record<string, string> = { protected: TEAL, coast: "#5a8fb4", flow: "#c9962a", friction: WARM };
const ENERGY_LABEL: Record<string, string> = { protected: "Protected", coast: "Coast", flow: "Engaged flow", friction: "Friction" };
const RETIRED_COLOR = "#dfe7e4";

/** Today's rotating "By the numbers": one figure per row (number left, words
 *  right) so it reads cleanly at phone width instead of three squeezed tiles. */
function metricList(ms: DigestMetric[]): string {
  if (!ms.length) return "";
  const rows = ms.map((m, i) => {
    const line = i === 0 ? "" : `border-top:1px solid ${BORDER};`;
    return `<tr>
      <td valign="top" width="72" style="width:72px;${line}padding:12px 14px 12px 0;white-space:nowrap">
        <div style="font:600 28px/1 ${SERIF};color:${INK}">${esc(m.value)}</div>
        ${m.unit ? `<div style="margin-top:4px;font:600 11px/1.2 ${SANS};letter-spacing:.06em;text-transform:uppercase;color:${INK_SOFT}">${esc(m.unit)}</div>` : ""}
      </td>
      <td valign="top" style="${line}padding:12px 0">
        <div style="font:700 14px/1.35 ${SANS};color:${INK}">${esc(m.label)}</div>
        <div style="margin-top:3px;font:400 13px/1.5 ${SANS};color:${INK_SOFT}">${esc(m.note)}</div>
      </td>
    </tr>`;
  }).join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>`;
}

const energySwatch = (energy: string) => `<span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${ENERGY_COLOR[energy] ?? RETIRED_COLOR};vertical-align:middle"></span>`;
const miniLabel = (t: string) => `<div style="font:700 10px/1 ${SANS};letter-spacing:.12em;text-transform:uppercase;color:${INK_SOFT}">${esc(t)}</div>`;

/** Group consecutive items into labelled spans (e.g. the weeks of each month). */
function spans<T>(items: T[], key: (t: T) => string): { key: string; n: number }[] {
  const out: { key: string; n: number }[] = [];
  for (const it of items) { const k = key(it); const last = out[out.length - 1]; if (last && last.key === k) last.n++; else out.push({ key: k, n: 1 }); }
  return out;
}
/** A row of centred labels, each spanning its group with a thin bracket line above. */
const spanRow = (groups: { label: string; n: number }[]) => `<tr>${groups.map((g) => `
      <td colspan="${g.n}" style="padding:6px 1px 0;vertical-align:top">
        <div style="border-top:1px solid ${INK_FAINT};padding-top:4px;text-align:${g.n < 3 ? "left" : "center"};font:600 10px/1.2 ${SANS};color:${INK_SOFT};white-space:nowrap;overflow:visible">${esc(g.label)}</div>
      </td>`).join("")}</tr>`;

/** The next 12 weeks as a row of energy-coloured blocks, each showing the date
 *  its week starts. "This week" sits above the current block, and each month's
 *  name is centred under all of its weeks, so the strip reads unambiguously. */
function weekStrip(weeks: BriefWeek[]): string {
  const w = (100 / weeks.length).toFixed(2);
  const marker = weeks.map((wk) => `<td width="${w}%" style="padding:0 1px 4px;font:700 9px/1 ${SANS};letter-spacing:.06em;text-transform:uppercase;color:${INK};white-space:nowrap;overflow:visible">${wk.current ? "This week" : ""}</td>`).join("");
  const blocks = weeks.map((wk) => `<td width="${w}%" style="padding:0 1px"><div title="${esc(wk.label)}" style="height:${wk.current ? 22 : 26}px;border-radius:4px;background:${ENERGY_COLOR[wk.energy] ?? RETIRED_COLOR};${wk.current ? `border:2px solid ${INK};` : ""}text-align:center;font:700 10px/${wk.current ? 22 : 26}px ${SANS};color:#ffffff">${wk.day}</div></td>`).join("");
  const months = spans(weeks, (wk) => wk.monthName).map((g) => ({ label: g.key, n: g.n }));
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed"><tr>${marker}</tr><tr>${blocks}</tr>${spanRow(months)}</table>`;
}

/** The road from this month to the exit, one thin block per month, with each
 *  year's label centred under its months (short form when a year has only a
 *  month or two on the road). */
function roadStrip(road: BriefMonth[]): string {
  const w = (100 / road.length).toFixed(2);
  const blocks = road.map((m) => `<td width="${w}%" style="padding:0 1px"><div title="${esc(`${m.month} ${m.year}`)}" style="height:14px;border-radius:2px;background:${ENERGY_COLOR[m.energy]}"></div></td>`).join("");
  const years = spans(road, (m) => String(m.year)).map((g) => ({ label: g.n >= 3 ? g.key : `’${g.key.slice(2)}`, n: g.n }));
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed"><tr>${blocks}</tr>${spanRow(years)}</table>`;
}

const legend = () => `<div style="margin-top:10px;font:400 11.5px/1.8 ${SANS};color:${INK_SOFT}">${["protected", "coast", "flow", "friction"].map((e) => `<span style="white-space:nowrap;margin-right:12px">${energySwatch(e)}&nbsp;${ENERGY_LABEL[e]}</span>`).join("")}</div>`;

/** "Where you are" built from the Wind-Down plan: this week, the next 12 weeks,
 *  what's coming, and the shape of the road to the exit. */
function windDownBlock(wd: WindDownBrief): string {
  const coming = wd.upcoming.slice(0, 3);
  const comingHtml = coming.length ? `<div style="margin-top:12px;font:400 13.5px/1.7 ${SANS};color:${INK_MID}">${coming.map((e) => `<strong style="color:${INK}">${esc(e.label)}</strong> ${inWeeks(e.weeksAway)} <span style="color:${INK_SOFT}">· ${esc(e.when)}</span>`).join("<br/>")}</div>` : "";
  const roadHtml = wd.road.length >= 3 ? `
      <div style="margin-top:20px">${miniLabel(`The road to ${wd.exit.when}`)}</div>
      <div style="height:9px"></div>${roadStrip(wd.road)}
      <div style="margin-top:8px;font:400 13px/1.55 ${SANS};color:${INK_MID}">${wd.workingWeeksLeft} working ${wd.workingWeeksLeft === 1 ? "week" : "weeks"} and ${wd.protectedWeeksLeft} protected between here and the exit.</div>` : "";
  return `
      <div style="margin-top:16px;border-left:3px solid ${ENERGY_COLOR[wd.thisWeek.energy] ?? TEAL};padding:3px 0 3px 13px">
        ${miniLabel(`This week · ${ENERGY_WORD[wd.thisWeek.energy] ?? wd.thisWeek.energy}`)}
        <div style="margin-top:7px;font:600 15px/1.45 ${SERIF};color:${INK}">${esc(wd.thisWeek.items.join(" · ") || wd.thisWeek.focus)}</div>
      </div>
      <div style="margin-top:20px">${miniLabel("The next 12 weeks")}</div>
      <div style="height:9px"></div>${weekStrip(wd.nextWeeks)}
      ${comingHtml}
      ${roadHtml}
      ${legend()}`;
}

export function renderDigestHtml(
  d: Digest,
  opts: { appUrl?: string; mcFan?: { src: string; startYear: number; endYear: number } } = {},
): string {
  const mv = moveLine(d);
  const feat = d.milestones[0] ?? null;
  const footerLink = opts.appUrl ? `<a href="${esc(opts.appUrl)}" style="color:${TEAL_DK};text-decoration:none;font-weight:600">Open your plan →</a> · ` : "";

  const mcPct = Math.round(d.monteCarlo.successRate * 100);
  const dpt = d.monteCarlo.deltaPts;
  const mcDelta = dpt == null ? `<span style="color:${INK_FAINT}">· first read</span>`
    : Math.abs(dpt) < 0.1 ? `<span style="color:${INK_SOFT}">· flat vs. yesterday</span>`
    : `<span style="color:${dpt > 0 ? UP : DOWN};font-weight:600">· ${dpt > 0 ? "▲" : "▼"} ${Math.abs(dpt).toFixed(1)} pts vs. yesterday</span>`;
  const healthColor = d.plan.health === "on-track" ? TEAL_DK : WARM;

  const idxLine = d.marketContext.indices.filter((i) => i.symbol !== "^TNX" && i.changePct != null)
    .map((i) => `${esc(i.label)} <span style="color:${i.changePct! >= 0 ? UP : DOWN}">${pct(i.changePct!)}</span>`).join(" &nbsp;·&nbsp; ");

  const rows: string[] = [];

  // ── Masthead ────────────────────────────────────────────────────────────────
  rows.push(`<tr><td style="background:${HEADER};border-bottom:1px solid ${BORDER};padding:22px 32px 20px">
      <div style="font:400 11px/1 ${SANS};letter-spacing:.2em;text-transform:uppercase;color:${INK_SOFT}">${esc(d.dateLabel)} · Weekday dispatch</div>
      <div style="height:8px"></div>
      <div style="font:600 26px/1.05 ${SERIF};color:${INK};letter-spacing:.01em">The Morning Glide</div>
      <div style="height:6px"></div>
      <div style="height:3px;width:44px;background:${TEAL}"></div>
    </td></tr>`);

  // ── Lede + the roundup (what's new, scannable) ──────────────────────────────
  rows.push(row(`<div style="font:400 18px/1.5 ${SERIF};color:${INK}">${esc(addressLede(d.greetingName, d.editorial, ledeNames(d)))}</div>`, "padding:24px 32px 0"));
  rows.push(row(`<div style="height:18px"></div>${kicker("The roundup")}<div style="height:12px"></div>${bullets(d.roundup.map(esc))}`));
  if (d.headlineMetrics.length) {
    rows.push(row(`<div style="height:12px"></div>${kicker("By the numbers")}<div style="height:10px"></div>${metricList(d.headlineMetrics)}`));
  }

  // ── The money — value, day move, plan odds, upside (one section) ─────────────
  const concPct = Math.round(d.portfolio.concentrationPct * 100);
  const concBlock = d.portfolio.concentratedSymbol && concPct > 0 && concPct < 100 ? `
      <div style="height:12px"></div>
      ${splitBar(concPct, WARM, TEAL)}
      <div style="margin-top:7px">${swatch(WARM, `${d.portfolio.concentratedSymbol} ${concPct}%`)} &nbsp;&nbsp; ${swatch(TEAL, `Diversified ${100 - concPct}%`)}</div>` : "";

  const moversBlock = d.portfolio.movers.length ? `
      <div style="height:16px"></div>
      <div style="font:700 10px/1 ${SANS};letter-spacing:.12em;text-transform:uppercase;color:${INK_SOFT}">Today's holding moves</div>
      <div style="height:8px"></div>
      ${moversChart(d.portfolio.movers)}` : "";

  // Funding-odds gauge: the Monte Carlo success rate as a meter, colored by health,
  // with the day-over-day delta and a scale caption so the fill level reads in context.
  const gaugeBlock = `
      <div style="height:18px"></div>
      ${kicker("Funding odds")}
      <div style="height:9px"></div>
      <div style="font:400 13px/1.4 ${SANS};color:${INK_SOFT}"><span style="font:700 24px/1 ${SERIF};color:${INK}">${mcPct}%</span> &nbsp;Monte Carlo odds of funding the plan to 100 ${mcDelta}</div>
      <div style="height:9px"></div>
      ${meterBar(mcPct, healthColor)}
      <div style="margin-top:7px;font:400 11px/1.4 ${SANS};color:${INK_FAINT}">Scale: 72% = good shape · 88%+ = plan intact</div>`;

  // The Monte Carlo fan chart (inline PNG) — the cone of possible futures. Shown
  // only when the route rasterized one; alt text covers images-off clients.
  const fanBlock = opts.mcFan ? `
      <div style="height:18px"></div>
      ${kicker("The range of outcomes")}
      <div style="height:9px"></div>
      <img src="${esc(opts.mcFan.src)}" width="536" alt="Monte Carlo projection of your net worth over time: a shaded band from the 10th to the 90th percentile with the median path as a line." style="display:block;width:100%;max-width:536px;height:auto;border:1px solid ${BORDER};border-radius:10px"/>
      <div style="margin-top:7px;font:400 11px/1.5 ${SANS};color:${INK_FAINT}"><span style="color:${TEAL_DK};font-weight:700">—</span> median path &nbsp;·&nbsp; <span style="color:${TEAL_DK}">▧</span> 10th–90th percentile range &nbsp;·&nbsp; ${opts.mcFan.startYear}–${opts.mcFan.endYear}</div>
      <div style="margin-top:4px;font:400 11px/1.5 ${SANS};color:${INK_FAINT}">Each path is a different market sequence. The wide end is the spread of where you could land — the plan is built to fund the lower edge, not just the middle.</div>` : "";

  rows.push(ruleRow);
  rows.push(row(`
      ${kicker("The money")}
      <div style="height:10px"></div>
      <div style="font:600 30px/1 ${SERIF};color:${INK}">${usd(d.portfolio.investable)}<span style="font:400 13px/1 ${SANS};color:${INK_SOFT}"> investable</span></div>
      <div style="height:7px"></div>
      <div style="font:600 14px/1.4 ${SANS};color:${mv.color}">${esc(mv.text)}</div>
      <div style="margin-top:5px;font:400 12px/1.5 ${SANS};color:${INK_SOFT}">Net worth ${usd(d.portfolio.netWorth)}${d.portfolio.concentratedSymbol ? ` · ${concPct}% in ${esc(d.portfolio.concentratedSymbol)}` : ""}</div>
      ${concBlock}
      ${moversBlock}
      <div style="height:18px"></div>
      <div style="font:600 16px/1.3 ${SERIF};color:${healthColor}">${esc(d.plan.headline)}</div>
      <div style="height:6px"></div>
      <div style="font:400 14px/1.6 ${SANS};color:${INK_MID}">${esc(d.plan.reassurance)}</div>
      ${gaugeBlock}
      ${fanBlock}
      ${d.upside ? `
      <div style="margin-top:14px;background:${TEAL_WASH};border-radius:12px;padding:14px 16px">
        ${kicker("Upside")}<div style="height:6px"></div>
        <div style="font:400 14px/1.6 ${SANS};color:${INK}">${esc(d.upside.note)}</div>
      </div>` : ""}`));

  // ── The market & the months ahead (synthesis) ───────────────────────────────
  rows.push(ruleRow);
  rows.push(row(`
      ${kicker("The market & the months ahead")}
      <div style="height:10px"></div>
      ${idxLine ? `<div style="font:600 13px/1.5 ${SANS};color:${INK_MID};margin-bottom:8px">${idxLine}</div>` : ""}
      <div style="font:400 14px/1.6 ${SANS};color:${INK_MID}">${esc(d.marketOutlook)}</div>`));

  // ── Where you are — one consolidated life/career block ──────────────────────
  rows.push(ruleRow);
  const phaseBlock = d.phaseAlert ? `
      <div style="margin-top:14px;background:${TEAL_WASH};border-radius:12px;padding:12px 15px;font:400 13px/1.55 ${SANS};color:${INK}">
        <strong style="color:${TEAL_DK}">Next up: ${esc(d.phaseAlert.next)}</strong> — ${d.phaseAlert.monthsAway === 0 ? "starting now" : `~${d.phaseAlert.monthsAway} month${d.phaseAlert.monthsAway === 1 ? "" : "s"} out`} (${d.phaseAlert.startYear}). ${esc(d.phaseAlert.whatChanges)}
      </div>` : "";
  const milestoneBlock = feat ? `
      <div style="margin-top:14px;background:${WARM_WASH};border:1px solid ${BORDER};border-left:4px solid ${WARM};border-radius:12px;padding:16px 18px">
        ${kicker("Milestone")}<div style="height:7px"></div>
        <div style="font:600 19px/1.25 ${SERIF};color:${INK}">${esc(feat.headline)}</div>
        <div style="height:6px"></div>
        <div style="font:400 14px/1.6 ${SANS};color:${INK_MID}">${esc(feat.note)}</div>
      </div>` : "";
  const actions = d.framing.actions.length ? `<div style="height:14px"></div>${bullets(d.framing.actions.map(esc))}` : "";
  const wdHtml = d.windDown ? windDownBlock(d.windDown) : "";
  rows.push(row(`
      ${kicker("Where you are")}
      <div style="height:10px"></div>
      <div style="font:600 17px/1.3 ${SERIF};color:${INK}">${esc(d.framing.seasonName)}${d.framing.seasonLabel ? ` <span style="font:400 13px/1 ${SANS};color:${INK_SOFT}">· ${esc(d.framing.seasonLabel)}</span>` : ""}</div>
      ${d.framing.tagline ? `<div style="margin-top:7px;font:400 14px/1.6 ${SANS};color:${INK_MID}">${esc(d.framing.tagline)}</div>` : ""}
      ${d.framing.permission ? `<div style="margin-top:12px;padding:4px 0 4px 14px;border-left:3px solid ${TEAL};font:italic 400 15px/1.5 ${SERIF};color:${INK_MID}">${esc(d.framing.permission)}</div>` : ""}
      ${wdHtml}
      ${milestoneBlock}
      ${phaseBlock}
      ${actions}`));

  // ── Thought for the day ─────────────────────────────────────────────────────
  rows.push(ruleRow);
  rows.push(row(`
      ${kicker("Thought for the day")}
      <div style="height:12px"></div>
      <div style="font:italic 400 18px/1.5 ${SERIF};color:${INK}">“${esc(d.motivation.quote)}”</div>
      ${d.motivation.attribution ? `<div style="margin-top:8px;font:400 12px/1 ${SANS};letter-spacing:.04em;color:${INK_SOFT}">— ${esc(d.motivation.attribution)}</div>` : ""}`));

  // ── Footer ──────────────────────────────────────────────────────────────────
  rows.push(row(`<div style="border-top:1px solid ${BORDER};padding-top:16px;font:400 12px/1.6 ${SANS};color:${INK_FAINT}">${footerLink}A morning note from your own plan. Not financial advice.</div>`, "padding:28px 32px 28px"));

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;background:${BG};padding:24px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:${CARD};border:1px solid ${BORDER};border-radius:18px;overflow:hidden">
    ${rows.join("\n")}
  </table>
</body></html>`;
}

export function renderDigestText(d: Digest): string {
  const mv = moveLine(d);
  const dpt = d.monteCarlo.deltaPts;
  const delta = dpt == null ? "(first read)" : Math.abs(dpt) < 0.1 ? "(flat vs. yesterday)" : `(${dpt > 0 ? "+" : "−"}${Math.abs(dpt).toFixed(1)} pts vs. yesterday)`;
  const L: string[] = [];
  L.push(`THE MORNING GLIDE — ${d.dateLabel}`);
  L.push("");
  L.push(addressLede(d.greetingName, d.editorial, ledeNames(d)));
  L.push("");
  L.push("THE ROUNDUP:");
  for (const r of d.roundup) L.push(`  • ${r}`);
  if (d.headlineMetrics.length) {
    L.push("");
    L.push("BY THE NUMBERS:");
    for (const m of d.headlineMetrics) L.push(`  ${m.label}: ${m.value} — ${m.note}`);
  }
  L.push("");
  L.push(`THE MONEY: ${usd(d.portfolio.investable)} investable · ${mv.text}`);
  L.push(`Net worth ${usd(d.portfolio.netWorth)}${d.portfolio.concentratedSymbol ? ` · ${Math.round(d.portfolio.concentrationPct * 100)}% in ${d.portfolio.concentratedSymbol}` : ""}`);
  L.push(`${d.plan.headline} ${d.plan.reassurance}`);
  L.push(`Monte Carlo odds of funding to 100: ${Math.round(d.monteCarlo.successRate * 100)}% ${delta}`);
  if (d.upside) L.push(`Upside: ${d.upside.note}`);
  L.push("");
  const idx = d.marketContext.indices.filter((i) => i.symbol !== "^TNX" && i.changePct != null).map((i) => `${i.label} ${pct(i.changePct!)}`).join(", ");
  L.push("THE MARKET & THE MONTHS AHEAD:");
  if (idx) L.push(`  ${idx}`);
  L.push(`  ${d.marketOutlook}`);
  L.push("");
  L.push(`WHERE YOU ARE: ${d.framing.seasonName}${d.framing.seasonLabel ? ` (${d.framing.seasonLabel})` : ""}`);
  if (d.framing.tagline) L.push(d.framing.tagline);
  if (d.framing.permission) L.push(`"${d.framing.permission}"`);
  if (d.windDown) {
    L.push(`This week at work (${ENERGY_WORD[d.windDown.thisWeek.energy] ?? d.windDown.thisWeek.energy}): ${d.windDown.thisWeek.items.join(" · ") || d.windDown.thisWeek.focus}`);
    for (const e of d.windDown.upcoming.slice(0, 3)) L.push(`  Coming up: ${e.label} ${inWeeks(e.weeksAway)} (${e.when})`);
    L.push(`  The road to ${d.windDown.exit.when}: ${d.windDown.workingWeeksLeft} working weeks and ${d.windDown.protectedWeeksLeft} protected.`);
  }
  if (d.milestones[0]) L.push(`★ ${d.milestones[0].headline} — ${d.milestones[0].note}`);
  if (d.phaseAlert) L.push(`Next up: ${d.phaseAlert.next} (${d.phaseAlert.startYear}, ~${d.phaseAlert.monthsAway}mo) — ${d.phaseAlert.whatChanges}`);
  for (const a of d.framing.actions) L.push(`  - ${a}`);
  L.push("");
  L.push(`THOUGHT FOR THE DAY: "${d.motivation.quote}"${d.motivation.attribution ? ` — ${d.motivation.attribution}` : ""}`);
  return L.join("\n");
}
