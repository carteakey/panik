import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Mood = "kalm_idle" | "panik" | "investigating" | "extra_panik" | "kalm_done";

interface Beat {
  mood: Mood;
  caption: string;
  subcaption: string;
  vibe: string;
  vibeColor: string;
  vibeBg: string;
  activeCol: number; // 0=PANIK, 1=INVESTIGATING, 2=NEEDS HUMAN, 3=KALM, -1=none
  cardTitle: string;
  cardTitle2?: string;
  cardMeta: string;
  cardMeta2?: string;
  cardChip: string;
  cmdText: string;
  banner?: string;
  shake: boolean;
  frames: number;
}

const WIDTH = 760;
const HEIGHT = 380;
const FPS = 10;

const BEATS: Beat[] = [
  {
    mood: "kalm_idle",
    caption: "KALM",
    subcaption: "All monitors green. Go touch grass.",
    vibe: "KALM",
    vibeColor: "#34D399",
    vibeBg: "#0F2D24",
    activeCol: -1,
    cardTitle: "",
    cardMeta: "",
    cardChip: "",
    cmdText: "$ curl -s /healthz -> {\"vibe\": \"KALM\", \"total_open\": 0}",
    shake: false,
    frames: 18,
  },
  {
    mood: "panik",
    caption: "PANIK",
    subcaption: "Uptime Kuma fires: Jellyfin 502!",
    vibe: "FULL PANIK",
    vibeColor: "#F87171",
    vibeBg: "#3B1219",
    activeCol: 0,
    cardTitle: "Jellyfin DOWN",
    cardMeta: "PNK-0001 • P1",
    cardMeta2: "host: fx505",
    cardChip: "ntfy pushed!",
    cmdText: "POST /webhooks/uptime-kuma -> PNK-0001 filed (P1)",
    shake: true,
    frames: 16,
  },
  {
    mood: "investigating",
    caption: "HMMM...",
    subcaption: "Agent claims TTL lease & logs findings",
    vibe: "MILD PANIK",
    vibeColor: "#FBBF24",
    vibeBg: "#33250B",
    activeCol: 1,
    cardTitle: "Jellyfin DOWN",
    cardMeta: "claimed: labot",
    cardMeta2: "lease: 30m",
    cardChip: "verified: OOM",
    cmdText: "panik_claim(\"PNK-0001\", \"labot\") -> lease locked",
    shake: false,
    frames: 16,
  },
  {
    mood: "extra_panik",
    caption: "EXTRA PANIK",
    subcaption: "Agent tries self-approve -> DENIED",
    vibe: "FULL PANIK",
    vibeColor: "#F87171",
    vibeBg: "#3B1219",
    activeCol: 2,
    cardTitle: "Restart host",
    cardTitle2: "or service?",
    cardMeta: "needs_human",
    cardMeta2: "risk: medium",
    cardChip: "human gate",
    cmdText: "POST /decide (labot) -> 403 SELF_APPROVAL_FORBIDDEN",
    banner: "403 SELF_APPROVAL_FORBIDDEN — nice try, labot",
    shake: true,
    frames: 20,
  },
  {
    mood: "kalm_done",
    caption: "KALM",
    subcaption: "Human approves -> verified -> wiki ready",
    vibe: "KALM",
    vibeColor: "#34D399",
    vibeBg: "#0F2D24",
    activeCol: 3,
    cardTitle: "Jellyfin DOWN",
    cardMeta: "PNK-0001 • kalm",
    cardMeta2: "rca recorded",
    cardChip: "wiki exported",
    cmdText: "panik_resolve(\"PNK-0001\") -> KALM + postmortem ready",
    shake: false,
    frames: 22,
  },
];

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderMemeMan(mood: Mood, frameIdx: number): string {
  const isPanik = mood === "panik" || mood === "extra_panik";
  const isExtra = mood === "extra_panik";
  const isKalm = mood === "kalm_idle" || mood === "kalm_done";

  const dx = isPanik ? ((frameIdx % 4 === 0 ? -3 : frameIdx % 4 === 2 ? 3 : 0) * (isExtra ? 1.5 : 1)) : 0;
  const dy = isPanik ? ((frameIdx % 2 === 0 ? -2 : 2) * (isExtra ? 1.4 : 1)) : 0;

  const skinFill = isExtra ? "#FCA5A5" : mood === "panik" ? "#FDE2E4" : "#E5E7EB";
  const shadeFill = isExtra ? "#F87171" : mood === "panik" ? "#F9BEC7" : "#CBD5E1";

  const halo = isKalm
    ? `<circle cx="118" cy="140" r="${78 + Math.sin(frameIdx * 0.4) * 3}" fill="none" stroke="#34D399" stroke-width="3" stroke-opacity="0.45" stroke-dasharray="10 6"/>`
    : "";

  const stressLines = isPanik
    ? `
      <g stroke="${isExtra ? "#F87171" : "#FBBF24"}" stroke-width="3.5" stroke-linecap="round">
        <path d="M36 90l-14-10M30 125H12M38 165l-15 8M198 88l15-10M204 125h18M196 165l15 8"/>
      </g>
      <path d="M185 96c6 10 6 18 0 22-6-4-6-12 0-22z" fill="#60A5FA"/>
      ${isExtra ? `<path d="M47 96c5 8 5 15 0 18-5-3-5-10 0-18z" fill="#60A5FA"/>` : ""}
    `
    : "";

  let eyes = "";
  let mouth = "";
  if (isKalm) {
    // Zen curved eyelids + peaceful smile
    eyes = `
      <path d="M78 130q14 9 28 0" fill="none" stroke="#111827" stroke-width="4.5" stroke-linecap="round"/>
      <path d="M126 130q14 9 28 0" fill="none" stroke="#111827" stroke-width="4.5" stroke-linecap="round"/>
    `;
    mouth = `<path d="M102 184q16 10 32 0" fill="none" stroke="#111827" stroke-width="4" stroke-linecap="round"/>`;
  } else if (mood === "investigating") {
    // Squinting detective eyes + flat hmm mouth
    eyes = `
      <rect x="77" y="124" width="28" height="9" rx="4" fill="#FFFFFF" stroke="#111827" stroke-width="2.5"/>
      <circle cx="95" cy="128.5" r="3.5" fill="#111827"/>
      <rect x="125" y="124" width="28" height="9" rx="4" fill="#FFFFFF" stroke="#111827" stroke-width="2.5"/>
      <circle cx="143" cy="128.5" r="3.5" fill="#111827"/>
      <path d="M76 118l28 4M126 122l28-4" stroke="#111827" stroke-width="3.5" stroke-linecap="round"/>
    `;
    mouth = `<path d="M103 185h28" stroke="#111827" stroke-width="4" stroke-linecap="round"/>`;
  } else {
    // Wide panik eyes + tiny panicked pupils + grimace
    const pupilR = isExtra ? 3.5 : 4.5;
    eyes = `
      <ellipse cx="92" cy="128" rx="15" ry="13" fill="#FFFFFF" stroke="#111827" stroke-width="3"/>
      <circle cx="94" cy="128" r="${pupilR}" fill="#111827"/>
      <ellipse cx="140" cy="128" rx="15" ry="13" fill="#FFFFFF" stroke="#111827" stroke-width="3"/>
      <circle cx="142" cy="128" r="${pupilR}" fill="#111827"/>
      <path d="M76 110l26-6M130 104l26 6" stroke="#111827" stroke-width="3.5" stroke-linecap="round"/>
    `;
    mouth = isExtra
      ? `<ellipse cx="117" cy="186" rx="16" ry="11" fill="#111827"/>`
      : `<path d="M98 188q19-11 38 0" fill="none" stroke="#111827" stroke-width="4.5" stroke-linecap="round"/>`;
  }

  return `
    <g transform="translate(${dx} ${dy})">
      ${halo}
      ${stressLines}
      <!-- Neck / Bust -->
      <path d="M84 205c2 24-12 38-28 48h124c-16-10-30-24-28-48z" fill="${shadeFill}"/>
      <!-- Head -->
      <path d="M118 68c34 0 56 27 56 64 0 36-20 78-56 78s-56-42-56-78c0-37 22-64 56-64z" fill="${skinFill}" stroke="#0F172A" stroke-width="3"/>
      <!-- Subtle Meme Man nose bridge & jaw shadow -->
      <path d="M148 80c15 10 23 30 23 53 0 31-16 66-46 73 22-14 31-45 31-73 0-24-4-41-8-53z" fill="${shadeFill}" opacity="0.55"/>
      <path d="M118 128l8 30-11 4" fill="none" stroke="#64748B" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
      ${eyes}
      ${mouth}
    </g>
  `;
}

function renderFrame(beat: Beat, frameIdx: number): string {
  const cols = [
    { name: "PANIK", x: 256, accent: "#F87171" },
    { name: "INVESTIGATING", x: 378, accent: "#A78BFA" },
    { name: "NEEDS HUMAN", x: 500, accent: "#FBBF24" },
    { name: "KALM", x: 622, accent: "#34D399" },
  ];

  const colMarkup = cols
    .map((col, idx) => {
      const isActive = beat.activeCol === idx;
      const border = isActive ? col.accent : "#273145";
      const cardMarkup = isActive
        ? `
          <rect x="${col.x + 6}" y="122" width="104" height="114" rx="8" fill="#1E2638" stroke="${col.accent}" stroke-width="1.8"/>
          <text x="${col.x + 13}" y="142" fill="#E6ECF5" font-family="Adwaita Sans, DejaVu Sans, sans-serif" font-size="11.5" font-weight="700">${esc(beat.cardTitle)}</text>
          ${beat.cardTitle2 ? `<text x="${col.x + 13}" y="156" fill="#E6ECF5" font-family="Adwaita Sans, DejaVu Sans, sans-serif" font-size="11.5" font-weight="700">${esc(beat.cardTitle2)}</text>` : ""}
          <text x="${col.x + 13}" y="174" fill="#93A1B8" font-family="DejaVu Sans Mono, monospace" font-size="9">${esc(beat.cardMeta)}</text>
          ${beat.cardMeta2 ? `<text x="${col.x + 13}" y="186" fill="#93A1B8" font-family="DejaVu Sans Mono, monospace" font-size="9">${esc(beat.cardMeta2)}</text>` : ""}
          <rect x="${col.x + 13}" y="198" width="90" height="22" rx="11" fill="${beat.vibeBg}" stroke="${beat.vibeColor}" stroke-width="1"/>
          <text x="${col.x + 58}" y="212" text-anchor="middle" fill="${beat.vibeColor}" font-family="Adwaita Sans, DejaVu Sans, sans-serif" font-size="9.5" font-weight="700">${esc(beat.cardChip)}</text>
        `
        : `<text x="${col.x + 58}" y="178" text-anchor="middle" fill="#475569" font-family="Adwaita Sans, DejaVu Sans, sans-serif" font-size="10.5">${idx === 0 ? "zero fires" : idx === 3 ? "peace" : "idle"}</text>`;

      return `
        <rect x="${col.x}" y="86" width="116" height="176" rx="10" fill="#131823" stroke="${border}" stroke-width="${isActive ? "2" : "1"}"/>
        <text x="${col.x + 10}" y="106" fill="${isActive ? col.accent : "#93A1B8"}" font-family="Adwaita Sans, DejaVu Sans, sans-serif" font-size="10" font-weight="800" letter-spacing="0.5">${col.name}</text>
        ${cardMarkup}
      `;
    })
    .join("");

  const bannerMarkup = beat.banner
    ? `
      <rect x="256" y="270" width="482" height="30" rx="8" fill="#4C0519" stroke="#F43F5E" stroke-width="1.5"/>
      <text x="497" y="289" text-anchor="middle" fill="#FDA4AF" font-family="DejaVu Sans Mono, monospace" font-size="12" font-weight="700">${esc(beat.banner)}</text>
    `
    : "";

  const captionColor =
    beat.mood === "extra_panik" || beat.mood === "panik"
      ? "#FB7185"
      : beat.mood === "investigating"
        ? "#FBBF24"
        : "#34D399";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
    <rect width="${WIDTH}" height="${HEIGHT}" rx="16" fill="#0B0E14"/>
    <rect x="1" y="1" width="${WIDTH - 2}" height="${HEIGHT - 2}" rx="15" fill="none" stroke="#273145" stroke-width="2"/>

    <!-- Left Meme Panel -->
    <rect x="16" y="16" width="222" height="292" rx="12" fill="#111622" stroke="#273145"/>
    ${renderMemeMan(beat.mood, frameIdx)}
    <text x="127" y="278" text-anchor="middle" fill="${captionColor}" font-family="Adwaita Sans, DejaVu Sans, sans-serif" font-size="25" font-weight="900" letter-spacing="1.5">${esc(beat.caption)}</text>
    <text x="127" y="298" text-anchor="middle" fill="#93A1B8" font-family="Adwaita Sans, DejaVu Sans, sans-serif" font-size="10">${esc(beat.subcaption)}</text>

    <!-- Right Top Bar -->
    <rect x="256" y="16" width="482" height="54" rx="10" fill="#131823" stroke="#273145"/>
    <rect x="268" y="27" width="32" height="32" rx="8" fill="#E11D48"/>
    <path d="M275 37l6 6-6 6M283 49h6" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    <path d="M289 43h3l2-5 2 10 2-5h3" stroke="#34D399" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    <text x="310" y="48" fill="#FFFFFF" font-family="Adwaita Sans, DejaVu Sans, sans-serif" font-size="19" font-weight="800">panik</text>
    <rect x="614" y="29" width="112" height="28" rx="14" fill="${beat.vibeBg}" stroke="${beat.vibeColor}" stroke-width="1.5"/>
    <text x="670" y="47" text-anchor="middle" fill="${beat.vibeColor}" font-family="Adwaita Sans, DejaVu Sans, sans-serif" font-size="11.5" font-weight="800" letter-spacing="0.8">${esc(beat.vibe)}</text>

    <!-- Kanban Columns -->
    ${colMarkup}
    ${bannerMarkup}

    <!-- Terminal Footer Strip -->
    <rect x="16" y="320" width="722" height="44" rx="10" fill="#0F141E" stroke="#273145"/>
    <text x="32" y="347" fill="#34D399" font-family="DejaVu Sans Mono, monospace" font-size="13" font-weight="700">${esc(beat.cmdText)}</text>
  </svg>`;
}

const repoRoot = join(import.meta.dir, "..");
const outGif = join(repoRoot, "assets", "panik-kalm.gif");
const tmpDir = "/tmp/panik-frames";

rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(tmpDir, { recursive: true });

let frameCounter = 0;
for (const beat of BEATS) {
  for (let i = 0; i < beat.frames; i++) {
    const num = String(frameCounter).padStart(4, "0");
    const svgPath = join(tmpDir, `frame-${num}.svg`);
    const pngPath = join(tmpDir, `frame-${num}.png`);
    writeFileSync(svgPath, renderFrame(beat, i), "utf8");
    const res = Bun.spawnSync(["rsvg-convert", svgPath, "-o", pngPath]);
    if (res.exitCode !== 0) {
      throw new Error(`rsvg-convert failed: ${res.stderr.toString()}`);
    }
    frameCounter += 1;
  }
}

const palettePath = join(tmpDir, "palette.png");
const p1 = Bun.spawnSync([
  "ffmpeg",
  "-y",
  "-framerate",
  String(FPS),
  "-i",
  join(tmpDir, "frame-%04d.png"),
  "-vf",
  "palettegen=max_colors=128:stats_mode=diff",
  palettePath,
]);
if (p1.exitCode !== 0) {
  throw new Error(`ffmpeg palettegen failed: ${p1.stderr.toString()}`);
}

const p2 = Bun.spawnSync([
  "ffmpeg",
  "-y",
  "-framerate",
  String(FPS),
  "-i",
  join(tmpDir, "frame-%04d.png"),
  "-i",
  palettePath,
  "-lavfi",
  "paletteuse=dither=none",
  "-loop",
  "0",
  outGif,
]);
if (p2.exitCode !== 0) {
  throw new Error(`ffmpeg paletteuse failed: ${p2.stderr.toString()}`);
}

const opt = Bun.spawnSync(["magick", outGif, "-layers", "Optimize", outGif]);
if (opt.exitCode !== 0) {
  throw new Error(`magick optimize failed: ${opt.stderr.toString()}`);
}

console.log(`Generated ${outGif} from ${frameCounter} frames.`);
