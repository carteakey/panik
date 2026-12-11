import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Mood = "kalm_idle" | "panik" | "investigating" | "extra_panik" | "kalm_done";

interface Beat {
  mood: Mood;
  caption: string;
  subcaption: string;
  vibe: string;
  vibeInk: string;
  vibeBg: string;
  activeCol: number; // 0=PANIK, 1=INVESTIGATING, 2=NEEDS HUMAN, 3=KALM, -1=none
  cardTitle: string;
  cardTitle2?: string;
  cardMeta: string;
  cardMeta2?: string;
  cardChip: string;
  cmdText: string;
  banner?: string;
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
    vibeInk: "#15803D",
    vibeBg: "#DCFCE7",
    activeCol: -1,
    cardTitle: "",
    cardMeta: "",
    cardChip: "",
    cmdText: "$ curl -s /healthz -> {\"vibe\": \"KALM\", \"total_open\": 0}",
    frames: 16,
  },
  {
    mood: "panik",
    caption: "PANIK",
    subcaption: "Uptime Kuma fires: Jellyfin 502!",
    vibe: "FULL PANIK",
    vibeInk: "#D92D20",
    vibeBg: "#FDECEC",
    activeCol: 0,
    cardTitle: "Jellyfin DOWN",
    cardMeta: "PNK-0001 • P1",
    cardMeta2: "host: fx505",
    cardChip: "ntfy pushed",
    cmdText: "POST /webhooks/uptime-kuma -> PNK-0001 filed [P1]",
    frames: 16,
  },
  {
    mood: "investigating",
    caption: "HMMM...",
    subcaption: "Agent claims TTL lease & logs findings",
    vibe: "MILD PANIK",
    vibeInk: "#B45309",
    vibeBg: "#FEF3C7",
    activeCol: 1,
    cardTitle: "Jellyfin DOWN",
    cardMeta: "lease: labot",
    cardMeta2: "ttl: 30m",
    cardChip: "verified",
    cmdText: "panik_claim(\"PNK-0001\", \"labot\") -> lease locked",
    frames: 16,
  },
  {
    mood: "extra_panik",
    caption: "EXTRA PANIK",
    subcaption: "Agent tries self-approve -> DENIED",
    vibe: "FULL PANIK",
    vibeInk: "#D92D20",
    vibeBg: "#FDECEC",
    activeCol: 2,
    cardTitle: "Restart host",
    cardTitle2: "or service?",
    cardMeta: "needs_human",
    cardMeta2: "risk: medium",
    cardChip: "human gate",
    cmdText: "POST /decide (labot) -> 403 SELF_APPROVAL_FORBIDDEN",
    banner: "403 SELF_APPROVAL_FORBIDDEN — nice try, labot",
    frames: 20,
  },
  {
    mood: "kalm_done",
    caption: "KALM",
    subcaption: "Human approves -> verified -> wiki ready",
    vibe: "KALM",
    vibeInk: "#15803D",
    vibeBg: "#DCFCE7",
    activeCol: 3,
    cardTitle: "Jellyfin DOWN",
    cardMeta: "PNK-0001 • kalm",
    cardMeta2: "rca recorded",
    cardChip: "wiki exported",
    cmdText: "panik_resolve(\"PNK-0001\") -> KALM + postmortem ready",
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

function renderPortraitSvg(mood: Mood): string {
  const isPanik = mood === "panik" || mood === "extra_panik";
  const isExtra = mood === "extra_panik";
  const isKalm = mood === "kalm_idle" || mood === "kalm_done";

  let eyes = "";
  let mouth = "";
  if (isKalm) {
    eyes = `
      <path d="M68 100q14 9 28 0" fill="none" stroke="#111111" stroke-width="5" stroke-linecap="round"/>
      <path d="M116 100q14 9 28 0" fill="none" stroke="#111111" stroke-width="5" stroke-linecap="round"/>
    `;
    mouth = `<path d="M92 154q16 10 32 0" fill="none" stroke="#111111" stroke-width="4.5" stroke-linecap="round"/>`;
  } else if (mood === "investigating") {
    eyes = `
      <rect x="67" y="94" width="28" height="9" rx="3" fill="#FFFFFF" stroke="#111111" stroke-width="3"/>
      <circle cx="85" cy="98.5" r="3.5" fill="#111111"/>
      <rect x="115" y="94" width="28" height="9" rx="3" fill="#FFFFFF" stroke="#111111" stroke-width="3"/>
      <circle cx="133" cy="98.5" r="3.5" fill="#111111"/>
      <path d="M66 87l28 4M116 91l28-4" stroke="#111111" stroke-width="4" stroke-linecap="round"/>
    `;
    mouth = `<path d="M93 155h28" stroke="#111111" stroke-width="4.5" stroke-linecap="round"/>`;
  } else {
    const pupilR = isExtra ? 3.5 : 4.5;
    eyes = `
      <ellipse cx="82" cy="98" rx="15" ry="13" fill="#FFFFFF" stroke="#111111" stroke-width="3.5"/>
      <circle cx="84" cy="98" r="${pupilR}" fill="#111111"/>
      <ellipse cx="130" cy="98" rx="15" ry="13" fill="#FFFFFF" stroke="#111111" stroke-width="3.5"/>
      <circle cx="132" cy="98" r="${pupilR}" fill="#111111"/>
      <path d="M66 80l26-6M120 74l26 6" stroke="#111111" stroke-width="4" stroke-linecap="round"/>
    `;
    mouth = isExtra
      ? `<ellipse cx="107" cy="156" rx="16" ry="11" fill="#111111"/>`
      : `<path d="M88 158q19-11 38 0" fill="none" stroke="#111111" stroke-width="5" stroke-linecap="round"/>`;
  }

  // Smooth grayscale shaded portrait to feed into 1-bit ImageMagick ordered-dither halftone
  return `<svg xmlns="http://www.w3.org/2000/svg" width="214" height="216" viewBox="0 0 214 216">
    <defs>
      <radialGradient id="skin" cx="42%" cy="38%" r="62%">
        <stop offset="0%" stop-color="#FFFFFF"/>
        <stop offset="65%" stop-color="${isExtra ? "#BDBDBD" : "#DCDCDC"}"/>
        <stop offset="100%" stop-color="${isExtra ? "#737373" : "#9A9A9A"}"/>
      </radialGradient>
    </defs>
    <rect width="214" height="216" fill="#FFFFFF"/>
    <path d="M74 175c2 22-12 32-28 41h124c-16-9-30-19-28-41z" fill="#A8A8A8" stroke="#111111" stroke-width="3"/>
    <path d="M108 38c34 0 56 27 56 64 0 36-20 78-56 78s-56-42-56-78c0-37 22-64 56-64z" fill="url(#skin)" stroke="#111111" stroke-width="3.5"/>
    <path d="M108 98l8 30-11 4" fill="none" stroke="#444444" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
    ${eyes}
    ${mouth}
    ${isPanik ? `<path d="M174 62c6 10 6 18 0 22-6-4-6-12 0-22z" fill="#525252" stroke="#111111" stroke-width="2"/>` : ""}
    ${isExtra ? `<path d="M38 62c5 8 5 15 0 18-5-3-5-10 0-18z" fill="#525252" stroke="#111111" stroke-width="2"/>` : ""}
  </svg>`;
}

function buildHalftonePortraits(tmpDir: string): Record<Mood, string> {
  const moods: Mood[] = ["kalm_idle", "panik", "investigating", "extra_panik", "kalm_done"];
  const map = {} as Record<Mood, string>;

  for (const mood of moods) {
    const svgPath = join(tmpDir, `portrait-${mood}.svg`);
    const rawPng = join(tmpDir, `portrait-${mood}-raw.png`);
    const htPng = join(tmpDir, `portrait-${mood}-ht.png`);
    writeFileSync(svgPath, renderPortraitSvg(mood), "utf8");

    const r1 = Bun.spawnSync(["rsvg-convert", svgPath, "-o", rawPng]);
    if (r1.exitCode !== 0) throw new Error(r1.stderr.toString());

    // True 1-bit Risograph halftone (transparent paper background, pure #141413 charcoal ink)
    const r2 = Bun.spawnSync([
      "magick",
      rawPng,
      "-colorspace",
      "Gray",
      "-level",
      "0%,96%",
      "-ordered-dither",
      "h4x4a",
      "-transparent",
      "white",
      "-fill",
      "#141413",
      "-opaque",
      "black",
      htPng,
    ]);
    if (r2.exitCode !== 0) throw new Error(r2.stderr.toString());

    // Create a vermilion risograph overprint channel (transparent white, #D92D20 ink) for PANIK shake
    if (mood === "panik" || mood === "extra_panik") {
      const overPng = join(tmpDir, `portrait-${mood}-riso.png`);
      const r3 = Bun.spawnSync([
        "magick",
        rawPng,
        "-colorspace",
        "Gray",
        "-level",
        "0%,96%",
        "-ordered-dither",
        "h4x4a",
        "-transparent",
        "white",
        "-fill",
        "#D92D20",
        "-colorize",
        "100",
        "-channel",
        "Alpha",
        "-evaluate",
        "multiply",
        "0.42",
        overPng,
      ]);
      if (r3.exitCode !== 0) throw new Error(r3.stderr.toString());
    }

    map[mood] = htPng;
  }
  return map;
}

function renderBaseFrameSvg(beat: Beat, frameIdx: number): string {
  const isPanik = beat.mood === "panik" || beat.mood === "extra_panik";
  const isExtra = beat.mood === "extra_panik";
  const isKalm = beat.mood === "kalm_idle" || beat.mood === "kalm_done";

  const cols = [
    { name: "PANIK", x: 256, rail: "#D92D20" },
    { name: "INVESTIGATING", x: 378, rail: "#141413" },
    { name: "NEEDS HUMAN", x: 500, rail: "#B45309" },
    { name: "KALM", x: 622, rail: "#15803D" },
  ];

  const colMarkup = cols
    .map((col, idx) => {
      const isActive = beat.activeCol === idx;
      const border = isActive ? "#141413" : "#D6CFC2";
      const cardMarkup = isActive
        ? `
          <rect x="${col.x + 8}" y="124" width="102" height="114" rx="2" fill="#141413"/>
          <rect x="${col.x + 6}" y="122" width="102" height="114" rx="2" fill="#F3EFE6" stroke="#141413" stroke-width="1.5"/>
          <rect x="${col.x + 6}" y="122" width="4" height="114" fill="${col.rail}"/>
          <text x="${col.x + 15}" y="142" fill="#141413" font-family="DejaVu Serif, Georgia, serif" font-size="10.8" font-weight="700">${esc(beat.cardTitle)}</text>
          ${beat.cardTitle2 ? `<text x="${col.x + 15}" y="156" fill="#141413" font-family="DejaVu Serif, Georgia, serif" font-size="10.8" font-weight="700">${esc(beat.cardTitle2)}</text>` : ""}
          <text x="${col.x + 15}" y="175" fill="#57534E" font-family="DejaVu Sans Mono, monospace" font-size="9">${esc(beat.cardMeta)}</text>
          ${beat.cardMeta2 ? `<text x="${col.x + 15}" y="187" fill="#57534E" font-family="DejaVu Sans Mono, monospace" font-size="9">${esc(beat.cardMeta2)}</text>` : ""}
          <rect x="${col.x + 15}" y="200" width="84" height="22" rx="2" fill="${beat.vibeBg}" stroke="${beat.vibeInk}" stroke-width="1.2"/>
          <text x="${col.x + 57}" y="214" text-anchor="middle" fill="${beat.vibeInk}" font-family="DejaVu Sans Mono, monospace" font-size="9" font-weight="700">${esc(beat.cardChip)}</text>
        `
        : `<text x="${col.x + 58}" y="178" text-anchor="middle" fill="#A8A29E" font-family="DejaVu Sans Mono, monospace" font-size="9.5">${idx === 0 ? "zero fires" : idx === 3 ? "peace" : "idle"}</text>`;

      return `
        <rect x="${col.x}" y="86" width="116" height="176" rx="2" fill="#FAF7F0" stroke="${border}" stroke-width="${isActive ? "1.5" : "1"}"/>
        <rect x="${col.x}" y="86" width="116" height="4" fill="${col.rail}"/>
        <text x="${col.x + 9}" y="107" fill="#141413" font-family="DejaVu Sans Mono, monospace" font-size="9.5" font-weight="700" letter-spacing="0.4">${col.name}</text>
        <line x1="${col.x + 8}" y1="114" x2="${col.x + 108}" y2="114" stroke="#D6CFC2" stroke-width="1"/>
        ${cardMarkup}
      `;
    })
    .join("");

  const bannerMarkup = beat.banner
    ? `
      <rect x="256" y="270" width="482" height="30" rx="2" fill="#FDECEC" stroke="#D92D20" stroke-width="1.5"/>
      <text x="497" y="289" text-anchor="middle" fill="#D92D20" font-family="DejaVu Sans Mono, monospace" font-size="11.5" font-weight="700">${esc(beat.banner)}</text>
    `
    : "";

  const ledVisible = isPanik ? frameIdx % 4 < 2 : true;
  const stressMarks = isPanik
    ? `<g stroke="#D92D20" stroke-width="3" stroke-linecap="square">
        <path d="M28 54l14 10M24 90h14M28 128l14-8M226 54l-14 10M230 90h-14M226 128l-14-8"/>
      </g>`
    : isKalm
      ? `<circle cx="127" cy="116" r="96" fill="none" stroke="#15803D" stroke-width="1.5" stroke-dasharray="6 5" opacity="0.55"/>`
      : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
    <defs>
      <pattern id="dotgrid" width="20" height="20" patternUnits="userSpaceOnUse">
        <circle cx="2" cy="2" r="1" fill="#CFC8B8"/>
      </pattern>
    </defs>

    <!-- Archival paper background + drafting dot grid -->
    <rect width="${WIDTH}" height="${HEIGHT}" fill="#F3EFE6"/>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#dotgrid)"/>
    <rect x="1" y="1" width="${WIDTH - 2}" height="${HEIGHT - 2}" fill="none" stroke="#141413" stroke-width="2"/>

    <!-- Left Meme Dispatch Plate -->
    <rect x="16" y="16" width="222" height="292" rx="2" fill="#FAF7F0" stroke="#141413" stroke-width="1.5"/>
    ${stressMarks}
    <line x1="26" y1="248" x2="228" y2="248" stroke="#D6CFC2" stroke-width="1"/>
    <text x="127" y="276" text-anchor="middle" fill="${isPanik ? "#D92D20" : beat.vibeInk}" font-family="DejaVu Serif, Georgia, serif" font-size="24" font-weight="700" letter-spacing="1">${esc(beat.caption)}</text>
    <text x="127" y="297" text-anchor="middle" fill="#57534E" font-family="DejaVu Sans Mono, monospace" font-size="9.5">${esc(beat.subcaption)}</text>

    <!-- Top Hardware Annunciator Header -->
    <rect x="256" y="16" width="482" height="54" rx="2" fill="#FAF7F0" stroke="#141413" stroke-width="1.5"/>
    <rect x="268" y="27" width="32" height="32" rx="3" fill="#F3EFE6" stroke="#141413" stroke-width="2"/>
    <rect x="269" y="28" width="30" height="8" fill="#D92D20"/>
    <path d="M274 42l5 4-5 4M281 51h5" stroke="#141413" stroke-width="2" stroke-linecap="square" fill="none"/>
    <path d="M287 46h3l2-5 2 9 2-4h3" stroke="#15803D" stroke-width="2" stroke-linecap="square" fill="none"/>

    <text x="310" y="47" fill="#141413" font-family="DejaVu Serif, Georgia, serif" font-size="21" font-weight="700">panik.</text>
    <text x="310" y="61" fill="#57534E" font-family="DejaVu Sans Mono, monospace" font-size="8.5" letter-spacing="0.8">UNIT 4911 • WAL-SQLITE • MCP/12</text>

    <!-- Physical Square LED + Vibe Stamp -->
    <rect x="598" y="28" width="128" height="30" rx="2" fill="${beat.vibeBg}" stroke="${beat.vibeInk}" stroke-width="1.5"/>
    <rect x="609" y="38" width="10" height="10" rx="1" fill="${ledVisible ? beat.vibeInk : beat.vibeBg}" stroke="#141413" stroke-width="1.2"/>
    <text x="673" y="47" text-anchor="middle" fill="${beat.vibeInk}" font-family="DejaVu Sans Mono, monospace" font-size="11" font-weight="700" letter-spacing="0.6">${esc(beat.vibe)}</text>

    <!-- Kanban Columns -->
    ${colMarkup}
    ${bannerMarkup}

    <!-- Terminal Footer Strip -->
    <rect x="16" y="320" width="722" height="44" rx="2" fill="#141413"/>
    <text x="30" y="346" fill="#EFECE4" font-family="DejaVu Sans Mono, monospace" font-size="12.5" font-weight="600">${esc(beat.cmdText)}</text>
    ${isExtra ? `<rect x="16" y="320" width="6" height="44" fill="#D92D20"/>` : ""}
  </svg>`;
}

const repoRoot = join(import.meta.dir, "..");
const outGif = join(repoRoot, "assets", "panik-kalm.gif");
const tmpDir = "/tmp/panik-frames";

rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(tmpDir, { recursive: true });

const portraits = buildHalftonePortraits(tmpDir);

let frameCounter = 0;
for (const beat of BEATS) {
  for (let i = 0; i < beat.frames; i++) {
    const num = String(frameCounter).padStart(4, "0");
    const svgPath = join(tmpDir, `frame-${num}.svg`);
    const basePng = join(tmpDir, `base-${num}.png`);
    const outPng = join(tmpDir, `frame-${num}.png`);
    writeFileSync(svgPath, renderBaseFrameSvg(beat, i), "utf8");

    const r1 = Bun.spawnSync(["rsvg-convert", svgPath, "-o", basePng]);
    if (r1.exitCode !== 0) throw new Error(`rsvg-convert failed: ${r1.stderr.toString()}`);

    const isPanik = beat.mood === "panik" || beat.mood === "extra_panik";
    const isExtra = beat.mood === "extra_panik";
    const dx = isPanik ? (i % 4 === 0 ? -3 : i % 4 === 2 ? 3 : 0) * (isExtra ? 1.5 : 1) : 0;
    const dy = isPanik ? (i % 2 === 0 ? -2 : 2) : 0;
    const px = 20 + Math.round(dx);
    const py = 26 + Math.round(dy);

    const args = ["magick", basePng, portraits[beat.mood]!, "-geometry", `+${px}+${py}`, "-composite"];
    if (isPanik) {
      const risoPng = join(tmpDir, `portrait-${beat.mood}-riso.png`);
      const rx = 20 - Math.round(dx) + (isExtra ? 4 : 2);
      const ry = 26 - Math.round(dy) + 1;
      args.push(risoPng, "-geometry", `+${rx}+${ry}`, "-composite");
    }
    args.push(outPng);

    const comp = Bun.spawnSync(args);
    if (comp.exitCode !== 0) throw new Error(`magick composite failed: ${comp.stderr.toString()}`);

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
  "palettegen=max_colors=64:stats_mode=diff",
  palettePath,
]);
if (p1.exitCode !== 0) throw new Error(`ffmpeg palettegen failed: ${p1.stderr.toString()}`);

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
if (p2.exitCode !== 0) throw new Error(`ffmpeg paletteuse failed: ${p2.stderr.toString()}`);

const opt = Bun.spawnSync(["magick", outGif, "-layers", "Optimize", outGif]);
if (opt.exitCode !== 0) throw new Error(`magick optimize failed: ${opt.stderr.toString()}`);

console.log(`Generated ${outGif} from ${frameCounter} frames.`);
