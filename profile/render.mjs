// Draws every profile card as an animated SVG (light + dark) into profile/cards/ and writes README.md.
// Edit profile/config.json, not this file. Real numbers come from profile/data/github.json (see fetch.mjs).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import sharp from "sharp";
import subsetFont from "subset-font";
import * as si from "simple-icons";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const P = (...a) => path.join(ROOT, ...a);
const config = JSON.parse(readFileSync(P("profile/config.json"), "utf8"));
const dataFile = P("profile/data/github.json");
const real = existsSync(dataFile) ? JSON.parse(readFileSync(dataFile, "utf8")) : null;
const SAMPLE = !real;
const FULL = 1280;
const HALF = 630;
const T = 150; // seconds per loop: cards build in the first seconds, stay put, clear just before the loop restarts

/* ---------- small helpers ---------- */
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const sha = (s) => createHash("sha1").update(s).digest("hex");
const seedOf = (s) => parseInt(sha(s).slice(0, 8), 16);
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hex2 = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, k) => "#" + hex2(a).map((v, i) => Math.round(v + (hex2(b)[i] - v) * k).toString(16).padStart(2, "0")).join("");
const relLum = (hex) => {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const fmtN = (n) => Number(n).toLocaleString("en-US");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
function wrap(s, max) {
  const lines = [];
  let cur = "";
  for (const w of s.split(/\s+/)) {
    if ((cur + " " + w).trim().length > max) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  return lines;
}

/* ---------- themes ---------- */
const THEMES = {
  dark: { name: "dark", dark: true, card: "#140A0B", border: "#2E1A1C", text: "#FBF3EC", sub: "#A98F8B", sq: ["#24100F", "#5A0D12", "#9A1218", "#E1141A", "#FF5A5E"] },
  light: { name: "light", dark: false, card: "#FBF3EC", border: "#EAD3CC", text: "#1E0B0C", sub: "#7A5E5A", sq: ["#F1E2DD", "#F7C6BF", "#F08A80", "#E1141A", "#9A0B10"] },
};

/* ---------- animation: one keyframe set per start time, so every card builds, holds, clears and loops ---------- */
const pc = (t) => `${((Math.min(t, T) / T) * 100).toFixed(3)}%`;
function makeCtx() {
  const kfs = new Map();
  const anim = (kind, s = 0, extra = {}) => {
    s = Math.min(7.5, Math.round(s * 20) / 20);
    const name = `${kind}${Math.round(s * 20)}${extra.key ?? ""}`;
    if (!kfs.has(name)) kfs.set(name, buildKf(kind, s, extra, name));
    return `an ${name}`;
  };
  const css = () => [...kfs.values()].join("");
  return { anim, css };
}
function buildKf(kind, s, extra, name) {
  const H = T - 2.4 + Math.min(0.9, 0.12 * s); // clear starts
  const E = H + 0.7; // cleared
  const hold = (hide, show, mid) => {
    const st = [[0, hide]];
    if (s > 0) st.push([s, hide]);
    if (mid) st.push([s + 0.35, mid]);
    st.push([s + 0.6, show], [H, show], [E, hide], [T, hide]);
    return st;
  };
  let stops;
  if (kind === "pop") stops = hold("opacity:0;transform:scale(.2)", "opacity:1;transform:scale(1)", "opacity:1;transform:scale(1.18)");
  else if (kind === "fade") stops = hold("opacity:0", "opacity:1");
  else if (kind === "rise") stops = hold("opacity:0;transform:translateY(8px)", "opacity:1;transform:translateY(0)");
  else if (kind === "flip") stops = hold("opacity:0;transform:scaleX(0)", "opacity:1;transform:scaleX(1)");
  else if (kind === "drop") stops = hold("opacity:0;transform:translateY(-34px)", "opacity:1;transform:translateY(0)", "opacity:1;transform:translateY(3px)");
  else if (kind === "pulse") stops = [[0, "opacity:0"], ...(s > 0 ? [[s, "opacity:0"]] : []), [s + 0.25, "opacity:.55"], [s + 0.6, "opacity:0"], [T, "opacity:0"]];
  else if (kind === "travel") {
    const d = extra.dist, a = "opacity:0;transform:translateX(0)", b = `opacity:0;transform:translateX(${d}px)`;
    stops = [[0, a], ...(s > 0 ? [[s, a]] : []), [s + 0.15, "opacity:1;transform:translateX(0)"], [s + 1.5, `opacity:1;transform:translateX(${d}px)`], [s + 1.7, b], [T, b]];
  } else if (kind === "draw") {
    const L = extra.len, d = extra.dur ?? 2;
    stops = [[0, `stroke-dashoffset:${L}`], ...(s > 0 ? [[s, `stroke-dashoffset:${L}`]] : []), [s + d, "stroke-dashoffset:0"], [H, "stroke-dashoffset:0"], [E, `stroke-dashoffset:${L}`], [T, `stroke-dashoffset:${L}`]];
  }
  return `@keyframes ${name}{${stops.map(([t, d]) => `${pc(t)}{${d}}`).join("")}}.${name}{animation-name:${name}}`;
}

/* ---------- svg building blocks ---------- */
const text = (x, y, s, o = {}) =>
  `<text x="${x}" y="${y}" font-size="${o.size ?? 18}" font-weight="${o.weight ?? 400}" fill="${o.fill}"${o.anchor ? ` text-anchor="${o.anchor}"` : ""}${o.cls ? ` class="${o.cls}"` : ""}>${esc(s)}</text>`;
const frame = (W, H, th) => `<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="14" fill="${th.card}" stroke="${th.border}"/>`;
const sq = (x, y, s, cls, rx = 2) => `<rect class="${cls}" x="${x}" y="${y}" width="${s}" height="${s}" rx="${rx}"/>`;
function title(ctx, th, name, cmd, right) {
  return `<g class="${ctx.anim("fade", 0.1)}">${sq(40, 34, 12, "l3", 2.5)}${text(64, 46, name, { size: 20, weight: 700, fill: th.text })}${cmd ? text(64 + (name.length + 2) * 12, 46, cmd, { size: 16, fill: th.sub }) : ""}${right ? text(-40 + (right.w ?? FULL), 46, right.text, { size: 14, fill: th.sub, anchor: "end" }) : ""}</g>`;
}
const sampleTag = (th, W) => (SAMPLE ? text(W - 40, 46, "Sample data", { size: 14, fill: th.sub, anchor: "end" }) : "");

const LINE = {
  AWS: `<path d="M7 18a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17.2 8.6 4.7 4.7 0 0 1 17.5 18z"/>`,
  Networking: `<circle cx="12" cy="5" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="19" cy="18" r="2"/><path d="M11 7 6 16M13 7l5 9M7 18h10"/>`,
  Observability: `<path d="M3 13h4l3-7 4 13 3-6h4"/>`,
  "AI Agents": `<rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 8V5.5M2.5 12v3M21.5 12v3M9.5 16.2h5"/><circle cx="12" cy="4.2" r="1.2"/><circle cx="9" cy="12.6" r="1"/><circle cx="15" cy="12.6" r="1"/>`,
  email: `<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>`,
  linkedin: `<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8.2" r="1"/><path d="M8 11v6M12 17v-6M12 13.5a2.5 2.5 0 0 1 5 0V17"/>`,
};
const SI = { Linux: "siLinux", Git: "siGit", GitHub: "siGithub", "GitHub Actions": "siGithubactions", Docker: "siDocker", Python: "siPython", Kubernetes: "siKubernetes", Terraform: "siTerraform", Helm: "siHelm", FastAPI: "siFastapi", Prometheus: "siPrometheus", Grafana: "siGrafana", Gmail: "siGmail" };
function icon(name, x, y, size, th) {
  const k = size / 24;
  if (LINE[name]) return `<g transform="translate(${x} ${y}) scale(${k})" fill="none" stroke="${th.sq[3]}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${LINE[name]}</g>`;
  const i = si[SI[name]];
  if (i) {
    const l = relLum(i.hex);
    const fill = (th.dark && l < 0.12) || (!th.dark && l > 0.75) ? th.text : "#" + i.hex;
    return `<path transform="translate(${x} ${y}) scale(${k})" d="${i.path}" fill="${fill}"/>`;
  }
  return `${sq(x, y, size, "l3", 6)}${text(x + size / 2, y + size * 0.68, name[0].toUpperCase(), { size: size * 0.55, weight: 700, fill: th.card, anchor: "middle" })}`;
}
const arrow = (x, y, th) => `<g transform="translate(${x} ${y})" fill="none" stroke="${th.sub}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M8 7h9v9"/></g>`;

/* ---------- data ---------- */
function sampleData() {
  const r = rng(7);
  const end = new Date(); end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - end.getUTCDay() - 52 * 7);
  const days = [];
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    days.push({ date: d.toISOString().slice(0, 10), contributionCount: r() < 0.38 ? 0 : Math.floor(r() ** 2 * 9) + 1 });
  }
  return {
    commits: 128, prs: 14, issues: 6, stars: 9, repos: 12,
    languages: [{ name: "Python", size: 46 }, { name: "HCL", size: 22 }, { name: "TypeScript", size: 18 }, { name: "YAML", size: 9 }, { name: "Shell", size: 5 }],
    repoLanguage: {},
    calendar: { total: days.reduce((s, d) => s + d.contributionCount, 0), days },
  };
}
const D = real ?? sampleData();

function allocate(langs) {
  const top = langs.slice(0, 4);
  const rest = langs.slice(4).reduce((s, l) => s + l.size, 0);
  const items = [...top, ...(rest > 0 ? [{ name: "other", size: rest }] : [])];
  const total = items.reduce((s, l) => s + l.size, 0) || 1;
  const exact = items.map((l) => (l.size / total) * 100);
  const cnt = exact.map(Math.floor);
  let left = 100 - cnt.reduce((a, b) => a + b, 0);
  exact.map((e, i) => [e - Math.floor(e), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left-- > 0) cnt[i]++; });
  items.forEach((l, i) => { if (cnt[i] === 0 && exact[i] > 0) { cnt[cnt.indexOf(Math.max(...cnt))]--; cnt[i] = 1; } });
  return items.map((l, i) => ({ name: l.name, count: cnt[i] }));
}
function calendarGrid(days) {
  const cols = [];
  const pos = new Map();
  for (const d of days) {
    const dow = new Date(d.date + "T00:00:00Z").getUTCDay();
    if (!cols.length || dow === 0) cols.push(new Array(7).fill(null));
    cols[cols.length - 1][dow] = d;
    pos.set(d.date, [cols.length - 1, dow]);
  }
  return { cols, pos };
}
function streaks(days) {
  let best = { len: 0, s: 0, e: -1 }, cur = 0, start = 0;
  days.forEach((d, i) => {
    if (d.contributionCount > 0) { if (!cur) start = i; cur++; if (cur > best.len) best = { len: cur, s: start, e: i }; } else cur = 0;
  });
  let i = days.length - 1;
  if (i >= 0 && days[i].contributionCount === 0) i--;
  const e = i; let c = 0;
  while (i >= 0 && days[i].contributionCount > 0) { c++; i--; }
  return { best, cur: { len: c, s: i + 1, e } };
}

/* ---------- 5x7 pixel font ---------- */
const GLYPHS = {
  A: ".###./#...#/#...#/#####/#...#/#...#/#...#", B: "####./#...#/#...#/####./#...#/#...#/####.", C: ".###./#...#/#..../#..../#..../#...#/.###.",
  D: "####./#...#/#...#/#...#/#...#/#...#/####.", E: "#####/#..../#..../####./#..../#..../#####", F: "#####/#..../#..../####./#..../#..../#....",
  G: ".###./#...#/#..../#.###/#...#/#...#/.###.", H: "#...#/#...#/#...#/#####/#...#/#...#/#...#", I: ".###./..#../..#../..#../..#../..#../.###.",
  J: "..###/...#./...#./...#./...#./#..#./.##..", K: "#...#/#..#./#.#../##.../#.#../#..#./#...#", L: "#..../#..../#..../#..../#..../#..../#####",
  M: "#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#", N: "#...#/##..#/#.#.#/#..##/#...#/#...#/#...#", O: ".###./#...#/#...#/#...#/#...#/#...#/.###.",
  P: "####./#...#/#...#/####./#..../#..../#....", Q: ".###./#...#/#...#/#...#/#.#.#/#..#./.##.#", R: "####./#...#/#...#/####./#.#../#..#./#...#",
  S: ".####/#..../#..../.###./....#/....#/####.", T: "#####/..#../..#../..#../..#../..#../..#..", U: "#...#/#...#/#...#/#...#/#...#/#...#/.###.",
  V: "#...#/#...#/#...#/#...#/#...#/.#.#./..#..", W: "#...#/#...#/#...#/#.#.#/#.#.#/##.##/#...#", X: "#...#/#...#/.#.#./..#../.#.#./#...#/#...#",
  Y: "#...#/#...#/.#.#./..#../..#../..#../..#..", Z: "#####/....#/...#./..#../.#.../#..../#####",
};
function nameCells(name) {
  const letters = [...name.toUpperCase()].filter((c) => GLYPHS[c]);
  const cells = [];
  letters.forEach((ch, li) => GLYPHS[ch].split("/").forEach((row, r) => [...row].forEach((v, c) => { if (v === "#") cells.push([li * 6 + c, r]); })));
  return { cells, cols: letters.length * 6 - 1 };
}

/* ---------- the cards ---------- */
const user = config.username;
const cards = [];

// 1. Header: MIHAI spelled out in a contribution-graph grid (no photo)
{
  const COLS = 43, ROWS = 9, gx = 40, gy = 34;
  const gp = (FULL - 80) / COLS, gc = gp - 4;
  const lines = wrap(config.tagline, Math.floor((FULL - 80) / 14.4));
  const ty = Math.round(gy + ROWS * gp + 48);
  const dy = ty + lines.length * 32 + 4;
  const H = dy + 38;
  const { cells, cols } = nameCells(config.name);
  const c0 = Math.floor((COLS - cols) / 2), r0 = Math.floor((ROWS - 7) / 2);
  const letter = cells.map(([c, r]) => [c + c0, r + r0]);
  const isLetter = new Set(letter.map(([c, r]) => `${c},${r}`));
  cards.push({
    id: "header", w: FULL, h: H,
    alt: `${config.name}: ${config.tagline}`,
    draw(th, ctx) {
      let o = frame(FULL, H, th);
      const rand = rng(seedOf("header"));
      const X = (c) => (gx + c * gp).toFixed(2), Y = (r) => (gy + r * gp).toFixed(2), S = gc.toFixed(2);
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        if (isLetter.has(`${c},${r}`)) continue;
        const v = rand(), lvl = v < 0.82 ? 0 : 1, s = rand() * 1.4;
        o += lvl === 0 ? sq(X(c), Y(r), S, "l0", 3) : `<rect class="l${lvl} ${ctx.anim("pop", s)}" x="${X(c)}" y="${Y(r)}" width="${S}" height="${S}" rx="3"/>`;
      }
      letter.forEach(([c, r]) => {
        const lvl = rand() < 0.55 ? 4 : 3;
        o += `<rect class="l${lvl} ${ctx.anim("pop", 0.5 + (c - c0) * 0.06)}" x="${X(c)}" y="${Y(r)}" width="${S}" height="${S}" rx="3"/>`;
      });
      letter.forEach(([c, r]) => {
        o += `<rect class="wh ${ctx.anim("pulse", 2.6 + (c - c0) * 0.05)}" x="${X(c)}" y="${Y(r)}" width="${S}" height="${S}" rx="3"/>`;
      });
      lines.forEach((line, i) => {
        o += text(FULL / 2, ty + i * 32, line, { size: 24, weight: 700, fill: th.text, anchor: "middle", cls: ctx.anim("rise", 2.4 + i * 0.2) });
      });
      const dw = 22 + config.detail.length * 9.6, dx = FULL / 2 - dw / 2;
      o += `<g class="${ctx.anim("rise", 2.9)}">${sq(dx, dy - 11, 11, "l3", 2.5)}${text(dx + 22, dy, config.detail, { size: 16, fill: th.sub })}</g>`;
      return o;
    },
  });
}

// 2. About, as a git log
{
  const n = config.about.length, H = 104 + n * 46 + 4;
  cards.push({
    id: "about", w: FULL, h: H, alt: "git log of what I have been building and learning, newest first",
    draw(th, ctx) {
      let o = frame(FULL, H, th) + title(ctx, th, "about", "git log --graph");
      const y0 = 104, len = (n - 1) * 46;
      o += `<line x1="62" y1="${y0}" x2="62" y2="${y0 + len}" stroke="${th.sq[2]}" stroke-width="3" stroke-dasharray="${len}" class="${ctx.anim("draw", 0.6, { len, dur: n * 0.5, key: "L" + len })}"/>`;
      config.about.forEach((c, i) => {
        const y = y0 + i * 46, s = 0.6 + i * 0.5, hash = sha(c.message).slice(0, 7);
        o += i === 0
          ? `<circle class="${ctx.anim("pop", s)}" cx="62" cy="${y}" r="8" fill="${th.card}" stroke="${th.sq[3]}" stroke-width="3"/>`
          : `<circle class="l3 ${ctx.anim("pop", s)}" cx="62" cy="${y}" r="8"/>`;
        let x = 104;
        o += `<g class="${ctx.anim("rise", s + 0.1)}">` + text(x, y + 6, hash, { size: 18, fill: th.sq[3] });
        x += 8 * 10.8;
        if (i === 0) { o += text(x, y + 6, "(HEAD -> main)", { size: 18, weight: 700, fill: th.sq[3] }); x += 15 * 10.8; }
        o += text(x, y + 6, c.message, { size: 18, fill: th.text }) + text(FULL - 40, y + 6, c.date, { size: 15, fill: th.sub, anchor: "end" }) + `</g>`;
      });
      return o;
    },
  });
}

// 3. Stack: one full grid, every tile the same size, no empty corners
{
  const items = config.stack, n = items.length;
  const COLS = [6, 5, 4, 7, 8, 3].find((c) => n % c === 0) ?? 6;
  const rows = Math.ceil(n / COLS), GAP = 16, TH = 140, top = 84;
  const TW = (FULL - 80 - (COLS - 1) * GAP) / COLS;
  const H = top + rows * TH + (rows - 1) * GAP + 40;
  cards.push({
    id: "stack", w: FULL, h: H, alt: `My stack: ${items.join(", ")}`,
    draw(th, ctx) {
      let o = frame(FULL, H, th) + title(ctx, th, "stack", `ls ~/stack | wc -l   ${n}`);
      items.forEach((name, i) => {
        const x = 40 + (i % COLS) * (TW + GAP), y = top + Math.floor(i / COLS) * (TH + GAP), cx = x + TW / 2;
        o += `<g class="${ctx.anim("flip", 0.3 + i * 0.1)}"><rect x="${x.toFixed(2)}" y="${y}" width="${TW.toFixed(2)}" height="${TH}" rx="12" fill="${th.sq[0]}" stroke="${th.border}"/>${icon(name, +(cx - 28).toFixed(2), y + 24, 56, th)}${text(+cx.toFixed(2), y + 116, name, { size: name.length > 11 ? 16 : 18, fill: th.text, anchor: "middle" })}</g>`;
      });
      return o;
    },
  });
}

// 4. Stats (towers of blocks, log scale)
cards.push({
  id: "stats", w: HALF, h: 320, alt: `GitHub numbers: ${D.commits} commits, ${D.prs} pull requests, ${D.issues} issues, ${D.stars} stars, ${D.repos} repos`,
  draw(th, ctx) {
    let o = frame(HALF, 320, th) + title(ctx, th, "stats", "", null) + sampleTag(th, HALF);
    if (!SAMPLE) o += text(64 + 6 * 12, 46, "commits: last 12 months", { size: 14, fill: th.sub });
    const items = [["commits", D.commits], ["PRs", D.prs], ["issues", D.issues], ["stars", D.stars], ["repos", D.repos]];
    items.forEach(([label, v], t) => {
      const cx = 40 + 55 * (2 * t + 1), n = v <= 0 ? 0 : Math.min(10, Math.max(1, Math.ceil(Math.log2(v + 1))));
      for (let i = 0; i < n; i++) {
        const lvl = Math.min(4, 1 + Math.floor(i / 2.5));
        o += `<rect class="l${lvl} ${ctx.anim("drop", 0.3 + t * 0.15 + i * 0.07)}" x="${cx - 30}" y="${268 - (i + 1) * 17}" width="60" height="13" rx="3"/>`;
      }
      o += text(cx, 268 - n * 17 - 12, fmtN(v), { size: 20, weight: 700, fill: th.text, anchor: "middle", cls: ctx.anim("fade", 0.6 + t * 0.15 + n * 0.07) });
      o += text(cx, 296, label, { size: 15, fill: th.sub, anchor: "middle" });
    });
    return o;
  },
});

// 5. Languages (100 squares)
{
  const langs = allocate(D.languages);
  cards.push({
    id: "languages", w: HALF, h: 320, alt: `Languages by share of code: ${langs.map((l) => `${l.name} ${l.count}%`).join(", ")}`,
    draw(th, ctx) {
      let o = frame(HALF, 320, th) + title(ctx, th, "languages", "1 square = 1%") + sampleTag(th, HALF);
      const fills = ["l4", "l3", "l2", "l1", "l0"];
      const flat = langs.flatMap((l, i) => Array(l.count).fill(i));
      flat.forEach((li, k) => {
        const r = Math.floor(k / 10), c = k % 10;
        o += `<rect class="${li === 4 ? "l0" : fills[li]} ${ctx.anim("pop", 0.3 + k * 0.03)}" x="${40 + c * 22}" y="${76 + r * 22}" width="18" height="18" rx="3.5"${li === 4 ? ` stroke="${th.sub}" stroke-width="1.2"` : ""}/>`;
      });
      langs.forEach((l, i) => {
        const y = 112 + i * 38;
        o += `<g class="${ctx.anim("rise", 0.6 + i * 0.25)}">` +
          (i === 4 ? `<rect x="320" y="${y - 12}" width="14" height="14" rx="3" fill="${th.sq[0]}" stroke="${th.sub}" stroke-width="1.2"/>` : sq(320, y - 12, 14, fills[i], 3)) +
          text(344, y, l.name, { size: 17, fill: th.text }) + text(HALF - 40, y, `${l.count}%`, { size: 17, weight: 700, fill: th.text, anchor: "end" }) + `</g>`;
      });
      return o;
    },
  });
}

// 6. Streak
{
  const days = D.calendar.days;
  const { cols, pos } = calendarGrid(days);
  const { best, cur } = streaks(days);
  const nz = days.map((d) => d.contributionCount).filter((c) => c > 0).sort((a, b) => a - b);
  const q = [0.25, 0.5, 0.75].map((f) => nz[Math.floor(nz.length * f)] ?? 1);
  const level = (c) => (c === 0 ? 0 : c <= q[0] ? 1 : c <= q[1] ? 2 : c <= q[2] ? 3 : 4);
  const pitch = Math.min(16, Math.floor(800 / cols.length)), cell = pitch - 3, gx = 40, gy = 120, H = 320;
  const range = (s) => (s.len ? `${fmtDate(days[s.s].date)} - ${fmtDate(days[s.e].date)}` : "no active streak");
  cards.push({
    id: "streak", w: FULL, h: H,
    alt: `${fmtN(D.calendar.total)} contributions in the last year, current streak ${cur.len} days, longest streak ${best.len} days`,
    draw(th, ctx) {
      let o = frame(FULL, H, th) + title(ctx, th, "streak", "contributions, last 12 months") + sampleTag(th, FULL);
      let lastMonth = -1;
      cols.forEach((col, c) => {
        const first = col.find(Boolean);
        const m = first ? Number(first.date.slice(5, 7)) : lastMonth;
        if (m !== lastMonth && c < cols.length - 2) o += text(gx + c * pitch, gy - 12, MONTHS[m - 1], { size: 13, fill: th.sub });
        lastMonth = m;
        col.forEach((d, r) => {
          if (!d) return;
          const l = level(d.contributionCount);
          o += l === 0 ? sq(gx + c * pitch, gy + r * pitch, cell, "l0", 2.5) : `<rect class="l${l} ${ctx.anim("pop", c * 0.04 + r * 0.01)}" x="${gx + c * pitch}" y="${gy + r * pitch}" width="${cell}" height="${cell}" rx="2.5"/>`;
        });
      });
      if (best.len) {
        const step = Math.min(0.06, 3 / best.len);
        for (let i = best.s; i <= best.e; i++) {
          const [c, r] = pos.get(days[i].date);
          o += `<rect class="l4 ${ctx.anim("pop", 3.4 + (i - best.s) * step)}" x="${gx + c * pitch}" y="${gy + r * pitch}" width="${cell}" height="${cell}" rx="2.5" stroke="${th.text}" stroke-width="1.6"/>`;
        }
      }
      const lx = gx + cols.length * pitch, ly = gy + 7 * pitch + 20;
      o += `<g>${sq(gx, ly, 12, "l4", 2.5).replace("<rect", `<rect stroke="${th.text}" stroke-width="1.6"`)}${text(gx + 22, ly + 11, "longest streak", { size: 14, fill: th.sub })}` +
        text(lx, ly + 11, "more", { size: 13, fill: th.sub, anchor: "end" }) + [0, 1, 2, 3, 4].map((i) => sq(lx - 39 - 85 + i * 17, ly, 12, `l${i}`, 2.5)).join("") +
        text(lx - 39 - 85 - 8, ly + 11, "less", { size: 13, fill: th.sub, anchor: "end" }) + `</g>`;
      const sx = 900;
      [["total contributions", fmtN(D.calendar.total), "last 12 months"], ["current streak", `${cur.len} ${cur.len === 1 ? "day" : "days"}`, range(cur)], ["longest streak", `${best.len} ${best.len === 1 ? "day" : "days"}`, range(best)]].forEach(([label, value, detail], i) => {
        const y = 84 + i * 78;
        o += `<g class="${ctx.anim("rise", 0.8 + i * 0.3)}">${text(sx, y, label, { size: 14, fill: th.sub })}${text(sx, y + 32, value, { size: 32, weight: 700, fill: th.text })}${text(sx, y + 52, detail, { size: 14, fill: th.sq[3] })}</g>`;
      });
      return o;
    },
  });
}

// 7. Projects: heading card + one card per repo; a "pair" (left/right) is drawn as two cards joined by a connector
cards.push({
  id: "projects-title", w: FULL, h: 80, alt: "Projects",
  draw(th, ctx) { return frame(FULL, 80, th) + title(ctx, th, "projects", "ls ~/projects"); },
});
const PAIR_W = 576, PAIR_LINK_W = +(PAIR_W * 8 / 45).toFixed(2), PH = 262;
config.projects.forEach((p, idx) => {
  const W = p.pair ? PAIR_W : HALF, H = PH;
  cards.push({
    id: `project-${idx}`, w: W, h: H, alt: `${p.name}: ${p.text}`, href: `https://github.com/${user}/${p.repo}`,
    draw(th, ctx) {
      let o = frame(W, H, th) + `<g class="${ctx.anim("pop", 0.2)}">${sq(36, 40, 13, "l3", 3)}</g>` + arrow(W - 56, 28, th);
      if (p.pair === "left") o += `<circle class="l3 ${ctx.anim("pop", 1.2)}" cx="${W}" cy="${H / 2}" r="8"/>`;
      if (p.pair === "right") o += `<circle class="l3 ${ctx.anim("pop", 3.4)}" cx="0" cy="${H / 2}" r="8"/>`;
      o += text(60, 52, p.name, { size: 25, weight: 700, fill: th.text, cls: ctx.anim("rise", 0.3) });
      wrap(p.text, Math.floor((W - 72) / 10.7)).slice(0, 4).forEach((line, i) => { o += text(36, 98 + i * 27, line, { size: 17, fill: th.text, cls: ctx.anim("rise", 0.6 + i * 0.2) }); });
      let x = 36;
      const lang = p.language ?? Object.entries(D.repoLanguage ?? {}).find(([k]) => k.toLowerCase() === p.repo.toLowerCase())?.[1] ?? null;
      o += `<g class="${ctx.anim("fade", 1.6)}">`;
      if (lang) { o += sq(x, 215, 12, "l3", 3) + text(x + 20, 227, lang, { size: 15, fill: th.text }); x += 20 + lang.length * 9 + 22; }
      p.tags.forEach((tag) => {
        const w = tag.length * 8.4 + 24;
        o += `<rect x="${x}" y="209" width="${w}" height="28" rx="6" fill="${th.sq[0]}" stroke="${th.border}"/>${text(x + w / 2, 227, tag, { size: 14, fill: th.sub, anchor: "middle" })}`;
        x += w + 10;
      });
      return o + `</g>`;
    },
  });
});
if (config.projects.some((p) => p.pair)) {
  cards.push({
    id: "pair-link", w: PAIR_LINK_W, h: PH, alt: "the same app, moved to the cloud",
    draw(th, ctx) {
      const W = PAIR_LINK_W, y = PH / 2;
      return `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${th.sq[2]}" stroke-width="3" stroke-dasharray="${W}" class="${ctx.anim("draw", 1.2, { len: W, dur: 1.2, key: "P" + Math.round(W) })}"/>` +
        `<path d="M${W - 18} ${y - 11}L${W - 5} ${y}L${W - 18} ${y + 11}" fill="none" stroke="${th.sq[3]}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" class="${ctx.anim("pop", 2.4)}"/>` +
        `<circle class="l4 ${ctx.anim("travel", 2.8, { dist: +(W - 26).toFixed(1), key: "D" + Math.round(W) })}" cx="8" cy="${y}" r="5"/>`;
    },
  });
}

// 8. Links
config.links.forEach((l, idx) => {
  cards.push({
    id: `link-${idx}`, w: HALF, h: 110, alt: `${l.label}: ${l.handle}`, href: l.url,
    draw(th, ctx) {
      return frame(HALF, 110, th) + `<g class="${ctx.anim("pop", 0.2)}">${icon(l.icon, 36, 36, 38, th)}</g>` + arrow(HALF - 56, 26, th) +
        text(96, 52, l.label, { size: 22, weight: 700, fill: th.text, cls: ctx.anim("rise", 0.4) }) +
        text(96, 78, l.handle, { size: 15, fill: th.sub, cls: ctx.anim("rise", 0.6) });
    },
  });
});

// 9. Footer
cards.push({
  id: "footer", w: FULL, h: 176, alt: "git push origin main: Everything up-to-date",
  draw(th, ctx) {
    let o = frame(FULL, 176, th);
    [..."$ git push origin main"].forEach((ch, i) => { if (ch !== " ") o += text(40 + i * 14.4, 56, ch, { size: 24, weight: 700, fill: i === 0 ? th.sq[3] : th.text, cls: ctx.anim("fade", 0.3 + i * 0.06) }); });
    for (let i = 0; i < 48; i++) o += `<rect class="l${1 + Math.floor(i / 12)} ${ctx.anim("pop", 1.6 + i * 0.045)}" x="${40 + i * 25}" y="80" width="20" height="20" rx="4"/>`;
    o += `<g class="${ctx.anim("rise", 4.1)}">${sq(40, 126, 13, "l3", 3)}${text(64, 138, "Everything up-to-date", { size: 22, weight: 700, fill: th.text })}</g>`;
    return o;
  },
});

/* ---------- fonts, svg assembly, validation ---------- */
const fontFiles = {
  400: readFileSync(P("node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2")),
  700: readFileSync(P("node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2")),
};
async function fontCss(body) {
  const chars = new Set("0123456789 .,:-");
  for (const m of body.matchAll(/<text[^>]*>([^<]*)<\/text>/g)) for (const ch of m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')) chars.add(ch);
  const str = [...chars].join("");
  let css = "";
  for (const w of [400, 700]) {
    const buf = await subsetFont(fontFiles[w], str, { targetFormat: "woff2" });
    css += `@font-face{font-family:'JB';font-weight:${w};src:url(data:font/woff2;base64,${buf.toString("base64")}) format('woff2')}`;
  }
  return css;
}
const baseCss = (th) => {
  const shades = Array.from({ length: 7 }, (_, i) => mix(th.sq[1], th.sq[4], i / 6));
  return [0, 1, 2, 3, 4].map((i) => `.l${i}{fill:${th.sq[i]}}`).join("") + shades.map((c, i) => `.q${i + 1}{fill:${c}}`).join("") +
    `.wh{fill:#fff;opacity:0}text{font-family:'JB',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}` +
    `.an{animation-duration:${T}s;animation-iteration-count:infinite;animation-timing-function:ease-out;transform-box:fill-box;transform-origin:center}` +
    `@media (prefers-reduced-motion:reduce){.an{animation:none!important}}`;
};

mkdirSync(P("profile/cards"), { recursive: true });
const outDir = process.env.PNG_DIR;
if (outDir) mkdirSync(outDir, { recursive: true });
for (const th of Object.values(THEMES)) {
  for (const card of cards) {
    const ctx = makeCtx();
    const body = card.draw(th, ctx);
    const css = (await fontCss(body)) + baseCss(th) + ctx.css();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${card.w}" height="${card.h}" viewBox="0 0 ${card.w} ${card.h}" role="img" aria-label="${esc(card.alt)}"><style>${css}</style>${body}</svg>\n`;
    const png = await sharp(Buffer.from(svg)).png().toBuffer(); // throws if the SVG is not valid
    if (outDir) writeFileSync(path.join(outDir, `${card.id}-${th.name}.png`), png);
    writeFileSync(P("profile/cards", `${card.id}-${th.name}.svg`), svg);
  }
}
console.log(`Rendered ${cards.length * 2} cards${SAMPLE ? " with sample data" : ""}.`);

/* ---------- README.md and local preview ---------- */
const pairL = config.projects.findIndex((p) => p.pair === "left"), pairR = config.projects.findIndex((p) => p.pair === "right");
const free = config.projects.map((_, i) => i).filter((i) => i !== pairL && i !== pairR);
const rows = [
  { items: [["header", "100%"]] },
  { items: [["about", "100%"]] },
  { items: [["stack", "100%"]] },
  { items: [["projects-title", "100%"]] },
  { items: free.map((i) => [`project-${i}`, "49%"]) },
  ...(pairL >= 0 ? [{ items: [[`project-${pairL}`, "45%"], ["pair-link", "8%"], [`project-${pairR}`, "45%"]], join: "" }] : []),
  { items: config.links.map((_, i) => [`link-${i}`, "49%"]) },
  { items: [["stats", "49%"], ["languages", "49%"]] },
  { items: [["streak", "100%"]] },
  { items: [["footer", "100%"]] },
];
const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
const pic = (c, w, mode) => {
  const img = mode
    ? `<img src="profile/cards/${c.id}-${mode}.svg" alt="${esc(c.alt)}" width="${w}">`
    : `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${c.id}-dark.svg"><img src="profile/cards/${c.id}-light.svg" alt="${esc(c.alt)}" width="${w}"></picture>`;
  return c.href ? `<a href="${esc(c.href)}">${img}</a>` : img;
};
const layout = (mode) => rows.map((r) => `<p>${r.items.map(([id, w]) => pic(byId[id], w, mode)).join(r.join ?? " ")}</p>`).join("\n\n");
writeFileSync(P("README.md"), `<!-- Generated by profile/render.mjs. Edit profile/config.json instead. -->\n${layout()}\n`);
const prev = (mode) => layout(mode).replaceAll("profile/cards/", "cards/");
writeFileSync(P("profile/preview.html"), `<!doctype html><meta charset="utf-8"><title>Profile preview</title>
<style>body{margin:0;font:14px ui-monospace,monospace}.bar{padding:12px;background:#161b22;color:#fff}button{font:inherit;margin-right:8px}
section{padding:24px 0}section>div{width:838px;max-width:100%;margin:0 auto}p{margin:0 0 16px}img{max-width:100%;vertical-align:top}.dark{background:#0d1117}.light{background:#fff}.light,.dark{display:none}body.d .dark,body.l .light{display:block}</style>
<body class="d"><div class="bar"><button onclick="document.body.className='d'">dark</button><button onclick="document.body.className='l'">light</button> GitHub README width (838px)${SAMPLE ? " - sample data" : ""}</div>
<section class="dark"><div>${prev("dark")}</div></section><section class="light"><div>${prev("light")}</div></section></body>\n`);
console.log("Wrote README.md and profile/preview.html");
