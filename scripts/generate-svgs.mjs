import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ASSETS_DIR = path.join(ROOT, "assets");
const ICONS = JSON.parse(fs.readFileSync(path.join(__dirname, "icons.json"), "utf8"));

const USERNAME = process.env.GITHUB_USERNAME || "Dinh-Duan";
const TOKEN = process.env.GITHUB_TOKEN || "";

const LANG_COLORS = {
  JavaScript: "#f1e05a",
  TypeScript: "#3178c6",
  Python: "#3572a5",
  Java: "#b07219",
  HTML: "#e34c26",
  CSS: "#563d7c",
  SCSS: "#c6538c",
  "C++": "#f34b7d",
  C: "#555555",
  Shell: "#89e051",
  Go: "#00add8",
  Rust: "#dea584",
  Vue: "#41b883",
  PHP: "#4f5d95",
  Kotlin: "#a97bff",
};

const EXCLUDED_LANGS = new Set([
  "HTML",
  "CSS",
  "SCSS",
  "Less",
  "Dockerfile",
  "Makefile",
  "Batchfile",
  "PowerShell",
]);

const FALLBACK_REPO_STATS = {
  publicRepos: 18,
  totalStars: 0,
  topLanguages: [
    { name: "JavaScript", pct: 53.5, color: "#f1e05a" },
    { name: "Python", pct: 33.8, color: "#3572a5" },
    { name: "TypeScript", pct: 9.5, color: "#3178c6" },
    { name: "Java", pct: 3.2, color: "#b07219" },
  ],
};

const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

async function fetchJson(url, options = {}) {
  const headers = {
    "User-Agent": "Dinh-Duan-Profile-Generator",
    Accept: "application/vnd.github+json",
    ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function fetchAllGraphQL() {
  if (!TOKEN) return null;
  const query = `
    query($login: String!) {
      user(login: $login) {
        repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
          totalCount
          nodes {
            stargazerCount
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
              edges {
                size
                node { name color }
              }
            }
          }
        }
        contributionsCollection {
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
              }
            }
          }
        }
      }
    }
  `;
  const data = await fetchJson("https://api.github.com/graphql", {
    method: "POST",
    body: JSON.stringify({ query, variables: { login: USERNAME } }),
  });
  const user = data?.data?.user;
  if (!user) return null;

  const nodes = user.repositories?.nodes || [];
  const publicRepos = user.repositories?.totalCount ?? nodes.length;
  const totalStars = nodes.reduce((s, r) => s + (r.stargazerCount || 0), 0);

  const langBytes = new Map();
  const langColorMap = new Map();
  for (const r of nodes) {
    for (const edge of r.languages?.edges || []) {
      const name = edge.node?.name;
      if (!name) continue;
      langBytes.set(name, (langBytes.get(name) || 0) + (edge.size || 0));
      if (edge.node?.color) langColorMap.set(name, edge.node.color);
    }
  }

  let langEntries = Array.from(langBytes.entries()).filter(([l]) => !EXCLUDED_LANGS.has(l));
  if (langEntries.length < 3) langEntries = Array.from(langBytes.entries());
  langEntries.sort((a, b) => b[1] - a[1]);
  const top5Raw = langEntries.slice(0, 5);
  const topTotal = top5Raw.reduce((s, [, b]) => s + b, 0) || 1;
  const topLanguages = top5Raw.map(([name, bytes]) => ({
    name,
    pct: (bytes / topTotal) * 100,
    color: LANG_COLORS[name] || langColorMap.get(name) || "#2dd4bf",
  }));

  const cal = user.contributionsCollection?.contributionCalendar;
  const days = (cal?.weeks || []).flatMap((w) =>
    w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount }))
  );

  return {
    publicRepos,
    totalStars,
    totalContributions: cal?.totalContributions ?? days.reduce((s, d) => s + d.count, 0),
    days,
    topLanguages,
  };
}

async function fetchContributionsPublic() {
  const res = await fetch(`https://github.com/users/${USERNAME}/contributions`, {
    headers: { "User-Agent": "Mozilla/5.0" },
  });
  if (!res.ok) throw new Error(`Public contributions HTTP ${res.status}`);
  const html = await res.text();

  const totalMatch = html.match(/([\d,]+)\s+contributions?\s+in the last year/i);
  const totalContributions = totalMatch ? Number(totalMatch[1].replace(/,/g, "")) : 0;

  const idToDate = new Map();
  for (const m of html.matchAll(/id="(contribution-day-component-[^"]+)"[^>]*data-date="(\d{4}-\d{2}-\d{2})"/g)) {
    idToDate.set(m[1], m[2]);
  }
  for (const m of html.matchAll(/data-date="(\d{4}-\d{2}-\d{2})"[^>]*id="(contribution-day-component-[^"]+)"/g)) {
    idToDate.set(m[2], m[1]);
  }

  const dateToCount = new Map();
  for (const m of html.matchAll(/for="(contribution-day-component-[^"]+)"[^>]*>(\d+|No)\s+contributions?/gi)) {
    const date = idToDate.get(m[1]);
    if (date) {
      dateToCount.set(date, m[2].toLowerCase() === "no" ? 0 : Number(m[2]));
    }
  }

  const days = Array.from(dateToCount.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, count]) => ({ date, count }));

  return {
    totalContributions: totalContributions || days.reduce((s, d) => s + d.count, 0),
    days,
  };
}

async function fetchGitHubData() {
  let publicRepos = FALLBACK_REPO_STATS.publicRepos;
  let totalStars = FALLBACK_REPO_STATS.totalStars;
  let topLanguages = FALLBACK_REPO_STATS.topLanguages;
  let contrib = null;

  try {
    const gql = await fetchAllGraphQL();
    if (gql && gql.days.length > 0) {
      publicRepos = gql.publicRepos;
      totalStars = gql.totalStars;
      topLanguages = gql.topLanguages;
      contrib = { totalContributions: gql.totalContributions, days: gql.days };
    }
  } catch (e) {
    console.warn("GraphQL fallback:", e.message);
  }

  if (!contrib) {
    try {
      const user = await fetchJson(`https://api.github.com/users/${USERNAME}`);
      const repos = await fetchJson(
        `https://api.github.com/users/${USERNAME}/repos?per_page=100&type=owner&sort=updated`
      );
      publicRepos = user.public_repos ?? repos.length;
      totalStars = repos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0);

      const langBytes = new Map();
      const nonForks = repos.filter((r) => !r.fork);
      await Promise.all(
        nonForks.slice(0, 30).map(async (r) => {
          try {
            const langs = await fetchJson(r.languages_url);
            for (const [lang, bytes] of Object.entries(langs)) {
              langBytes.set(lang, (langBytes.get(lang) || 0) + bytes);
            }
          } catch {
            if (r.language) langBytes.set(r.language, (langBytes.get(r.language) || 0) + 1000);
          }
        })
      );
      let langEntries = Array.from(langBytes.entries()).filter(([l]) => !EXCLUDED_LANGS.has(l));
      if (langEntries.length < 3) langEntries = Array.from(langBytes.entries());
      langEntries.sort((a, b) => b[1] - a[1]);
      const top5Raw = langEntries.slice(0, 5);
      const topTotal = top5Raw.reduce((s, [, b]) => s + b, 0) || 1;
      if (top5Raw.length > 0) {
        topLanguages = top5Raw.map(([name, bytes]) => ({
          name,
          pct: (bytes / topTotal) * 100,
          color: LANG_COLORS[name] || "#2dd4bf",
        }));
      }
    } catch (e) {
      console.warn("REST API rate-limited locally, using cached repo/language stats:", e.message);
    }

    contrib = await fetchContributionsPublic();
  }

  let longestStreak = 0;
  let running = 0;
  let activeDays = 0;
  for (const d of contrib.days) {
    if (d.count > 0) {
      activeDays++;
      running++;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 0;
    }
  }

  const weeks = [];
  const days = contrib.days;
  const endIdx = days.length;
  const startIdx = Math.max(0, endIdx - 52 * 7);
  for (let i = startIdx; i < endIdx; i += 7) {
    const slice = days.slice(i, i + 7);
    weeks.push({
      startDate: slice[0]?.date || "",
      count: slice.reduce((s, d) => s + d.count, 0),
    });
  }

  return {
    publicRepos,
    totalStars,
    totalContributions: contrib.totalContributions,
    longestStreak,
    activeDays,
    topLanguages,
    weeks,
    updatedAt: new Date().toISOString().slice(0, 10),
  };
}

function buildHeroSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="238" viewBox="0 0 880 238" fill="none" role="img" aria-label="Phan Dinh Duan - Fullstack Developer">
  <defs>
    <linearGradient id="heroBg" x1="0" y1="0" x2="880" y2="238" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0d121a"/>
      <stop offset="55%" stop-color="#101722"/>
      <stop offset="100%" stop-color="#0e1420"/>
    </linearGradient>
    <linearGradient id="skyGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#070b16"/>
      <stop offset="60%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#172036"/>
    </linearGradient>
    <linearGradient id="lampCone" x1="0.5" y1="0" x2="0.5" y2="1">
      <stop offset="0%" stop-color="#fbbf24" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#fbbf24" stop-opacity="0.02"/>
    </linearGradient>
    <linearGradient id="screenGlow" x1="0.5" y1="0" x2="0.5" y2="1">
      <stop offset="0%" stop-color="#2dd4bf" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#06b6d4" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="nameGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#f8fafc"/>
      <stop offset="70%" stop-color="#e2e8f0"/>
      <stop offset="100%" stop-color="#99f6e4"/>
    </linearGradient>
    <clipPath id="sceneClip">
      <rect x="524" y="21" width="336" height="196" rx="12"/>
    </clipPath>
    <style>
      .sans { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif; }
      .mono { font-family: 'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
      @keyframes blink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
      @keyframes pulseDot { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
      @keyframes twinkle1 { 0%, 100% { opacity: 0.95; } 50% { opacity: 0.2; } }
      @keyframes twinkle2 { 0%, 100% { opacity: 0.25; } 50% { opacity: 0.95; } }
      @keyframes drift { 0% { transform: translateX(0px); } 50% { transform: translateX(14px); } 100% { transform: translateX(0px); } }
      @keyframes steam {
        0% { transform: translateY(0px); opacity: 0; }
        25% { opacity: 0.7; }
        100% { transform: translateY(-16px); opacity: 0; }
      }
      @keyframes eq1 { 0%, 100% { height: 5px; y: 201px; } 50% { height: 13px; y: 193px; } }
      @keyframes eq2 { 0%, 100% { height: 12px; y: 194px; } 50% { height: 5px; y: 201px; } }
      @keyframes eq3 { 0%, 100% { height: 7px; y: 199px; } 50% { height: 14px; y: 192px; } }
      @keyframes eq4 { 0%, 100% { height: 10px; y: 196px; } 50% { height: 4px; y: 202px; } }
      @keyframes catBlink { 0%, 92%, 100% { opacity: 1; } 95%, 97% { opacity: 0; } }
      @keyframes codePulse { 0%, 100% { opacity: 0.95; } 50% { opacity: 0.55; } }
      .cursor { animation: blink 1.1s step-end infinite; }
      .dot { animation: pulseDot 2.4s ease-in-out infinite; }
      .st1 { animation: twinkle1 3.2s ease-in-out infinite; }
      .st2 { animation: twinkle2 2.7s ease-in-out infinite; }
      .st3 { animation: twinkle1 4.1s ease-in-out infinite; }
      .cloud { animation: drift 16s ease-in-out infinite; }
      .steam1 { animation: steam 2.6s ease-out infinite; }
      .steam2 { animation: steam 2.6s ease-out 1.3s infinite; }
      .bar1 { animation: eq1 0.9s ease-in-out infinite; }
      .bar2 { animation: eq2 0.75s ease-in-out infinite; }
      .bar3 { animation: eq3 1.05s ease-in-out infinite; }
      .bar4 { animation: eq4 0.85s ease-in-out infinite; }
      .cat-eye { animation: catBlink 4.8s ease-in-out infinite; }
      .code-glow { animation: codePulse 3.5s ease-in-out infinite; }
    </style>
  </defs>

  <!-- Card Frame -->
  <rect x="0.5" y="0.5" width="879" height="237" rx="14" fill="url(#heroBg)" stroke="#212836"/>

  <!-- Left Content -->
  <!-- Status Pill -->
  <rect x="30" y="22" width="218" height="24" rx="12" fill="#151d2a" stroke="#233044"/>
  <circle class="dot" cx="45" cy="34" r="3.8" fill="#2dd4bf"/>
  <text x="57" y="38" class="mono" font-size="11" fill="#94a3b8">fullstack dev · hcmute · vn</text>

  <!-- Main Heading -->
  <text x="30" y="86" class="sans" font-size="34" font-weight="800" letter-spacing="-0.8" fill="url(#nameGrad)">DinhDuan</text>
  <text x="212" y="85" class="sans" font-size="15.5" font-weight="500" fill="#64748b">/  Phan Dinh Duan</text>

  <!-- Personal About Lines (Clean, Friendly, No AI / No Next.js) -->
  <text x="30" y="117" class="sans" font-size="13.5" fill="#94a3b8">Hey! I'm <tspan font-weight="600" fill="#e2e8f0">Duẩn</tspan>, a final-year IT student at <tspan font-weight="600" fill="#e2e8f0">HCMUTE</tspan> building web apps end-to-end.</text>
  <text x="30" y="139" class="sans" font-size="13.5" fill="#94a3b8">Mostly working with <tspan font-weight="600" fill="#cbd5e1">React, Angular, Node.js, MongoDB &amp; Redis</tspan>.</text>
  <text x="30" y="161" class="sans" font-size="13.5" fill="#94a3b8">Open to collaborating on interesting web projects.</text>
  <rect class="cursor" x="342" y="159" width="8.5" height="2.4" rx="1" fill="#2dd4bf"/>

  <!-- Subtle Divider -->
  <line x1="30" y1="181" x2="496" y2="181" stroke="#1c2432" stroke-width="1"/>

  <!-- Equalizer + Now Playing Footer -->
  <rect class="bar1" x="30" y="199" width="3" height="7" rx="1" fill="#2dd4bf"/>
  <rect class="bar2" x="35" y="194" width="3" height="12" rx="1" fill="#38bdf8"/>
  <rect class="bar3" x="40" y="197" width="3" height="9" rx="1" fill="#fbbf24"/>
  <rect class="bar4" x="45" y="200" width="3" height="6" rx="1" fill="#2dd4bf"/>

  <text x="58" y="204" class="mono" font-size="11.5" fill="#64748b">now playing · <tspan fill="#94a3b8">lo-fi beats &amp; iced coffee</tspan></text>
  <text x="496" y="204" text-anchor="end" class="mono" font-size="11.5" fill="#475569">github.com/Dinh-Duan</text>

  <!-- Right Pixel-Art Cozy Night Coding Desk Scene -->
  <g clip-path="url(#sceneClip)" transform="translate(0, 3)">
    <!-- Night Sky -->
    <rect x="524" y="18" width="336" height="196" fill="url(#skyGrad)"/>

    <!-- Window Frame Glow -->
    <rect x="536" y="28" width="312" height="132" rx="6" fill="#0b1120" stroke="#1e293b" stroke-width="2"/>

    <!-- Twinkling Pixel Stars -->
    <rect class="st1" x="554" y="42" width="3" height="3" fill="#e2e8f0"/>
    <rect class="st2" x="584" y="56" width="2" height="2" fill="#99f6e4"/>
    <rect class="st3" x="614" y="38" width="3" height="3" fill="#fde68a"/>
    <rect class="st2" x="654" y="48" width="2" height="2" fill="#e2e8f0"/>
    <rect class="st1" x="708" y="38" width="3" height="3" fill="#38bdf8"/>
    <rect class="st3" x="748" y="52" width="2" height="2" fill="#e2e8f0"/>
    <rect class="st2" x="822" y="76" width="3" height="3" fill="#fde68a"/>
    <rect class="st1" x="562" y="82" width="2" height="2" fill="#cbd5e1"/>
    <rect class="st3" x="762" y="84" width="2" height="2" fill="#99f6e4"/>

    <!-- Drifting Pixel Clouds -->
    <g class="cloud" opacity="0.24">
      <rect x="650" y="54" width="32" height="6" fill="#64748b"/>
      <rect x="656" y="48" width="18" height="6" fill="#94a3b8"/>
      <rect x="728" y="72" width="26" height="5" fill="#64748b"/>
      <rect x="734" y="67" width="14" height="5" fill="#94a3b8"/>
    </g>

    <!-- Glowing Crescent Moon -->
    <circle cx="806" cy="54" r="22" fill="#fde68a" opacity="0.09"/>
    <g fill="#fde68a">
      <rect x="802" y="40" width="8" height="3"/>
      <rect x="798" y="43" width="8" height="3"/>
      <rect x="795" y="46" width="7" height="4"/>
      <rect x="794" y="50" width="6" height="8"/>
      <rect x="795" y="58" width="7" height="4"/>
      <rect x="798" y="62" width="10" height="3"/>
      <rect x="802" y="65" width="9" height="3"/>
      <rect x="809" y="62" width="4" height="3"/>
    </g>

    <!-- Subtle Distant City Skyline Silhouette -->
    <g fill="#121a2d">
      <rect x="538" y="128" width="24" height="32"/>
      <rect x="566" y="116" width="22" height="44"/>
      <rect x="594" y="132" width="20" height="28"/>
      <rect x="758" y="116" width="24" height="44"/>
      <rect x="786" y="128" width="16" height="32"/>
      <rect x="830" y="124" width="16" height="36"/>
    </g>
    <!-- Tiny lit city windows -->
    <g fill="#fbbf24" opacity="0.45">
      <rect x="572" y="124" width="3" height="3"/>
      <rect x="578" y="132" width="3" height="3"/>
      <rect x="764" y="124" width="3" height="3"/>
      <rect x="772" y="132" width="3" height="3"/>
      <rect x="835" y="132" width="3" height="3"/>
    </g>

    <!-- Wooden Desk Surface -->
    <rect x="524" y="160" width="336" height="6" fill="#473325"/>
    <rect x="524" y="166" width="336" height="48" fill="#2b1e16"/>
    <rect x="524" y="166" width="336" height="2" fill="#3b291e"/>

    <!-- Warm Lamp Light Cone -->
    <polygon points="562,116 588,116 616,174 534,174" fill="url(#lampCone)"/>

    <!-- Cozy Pixel Desk Lamp (Left) -->
    <rect x="556" y="162" width="24" height="5" fill="#475569"/>
    <rect x="564" y="158" width="8" height="4" fill="#64748b"/>
    <rect x="566" y="122" width="4" height="36" fill="#64748b"/>
    <rect x="566" y="114" width="14" height="4" fill="#64748b"/>
    <rect x="566" y="106" width="18" height="8" fill="#f59e0b"/>
    <rect x="562" y="114" width="26" height="5" fill="#fbbf24"/>
    <rect x="568" y="119" width="14" height="2" fill="#fef3c7"/>

    <!-- Tiny Pixel Plant (Far Left) -->
    <rect x="536" y="154" width="14" height="12" fill="#b45309"/>
    <rect x="534" y="152" width="18" height="4" fill="#d97706"/>
    <rect x="539" y="144" width="4" height="8" fill="#10b981"/>
    <rect x="544" y="140" width="4" height="12" fill="#34d399"/>
    <rect x="548" y="146" width="3" height="6" fill="#059669"/>

    <!-- Monitor Screen Ambient Glow -->
    <rect x="616" y="70" width="136" height="90" rx="8" fill="url(#screenGlow)"/>

    <!-- Widescreen Pixel Monitor -->
    <rect x="626" y="78" width="116" height="72" rx="4" fill="#1e293b" stroke="#334155" stroke-width="2"/>
    <rect x="632" y="84" width="104" height="58" fill="#090d16"/>
    <rect x="676" y="150" width="16" height="10" fill="#334155"/>
    <rect x="664" y="158" width="40" height="5" fill="#475569"/>
    <rect x="732" y="145" width="3" height="2" fill="#2dd4bf"/>

    <!-- Colorful Pixel Code Lines on Monitor -->
    <g class="code-glow">
      <rect x="640" y="91" width="14" height="4" fill="#c084fc"/>
      <rect x="658" y="91" width="24" height="4" fill="#38bdf8"/>
      <rect x="686" y="91" width="12" height="4" fill="#94a3b8"/>
      <rect x="646" y="99" width="18" height="4" fill="#2dd4bf"/>
      <rect x="668" y="99" width="30" height="4" fill="#fbbf24"/>
      <rect x="702" y="99" width="16" height="4" fill="#f472b6"/>
      <rect x="646" y="107" width="10" height="4" fill="#38bdf8"/>
      <rect x="660" y="107" width="28" height="4" fill="#34d399"/>
      <rect x="692" y="107" width="18" height="4" fill="#e2e8f0"/>
      <rect x="652" y="115" width="22" height="4" fill="#f472b6"/>
      <rect x="678" y="115" width="36" height="4" fill="#2dd4bf"/>
      <rect x="646" y="123" width="16" height="4" fill="#fbbf24"/>
      <rect x="666" y="123" width="20" height="4" fill="#38bdf8"/>
      <rect x="640" y="131" width="12" height="4" fill="#c084fc"/>
      <rect x="656" y="131" width="18" height="4" fill="#34d399"/>
      <rect class="cursor" x="678" y="131" width="5" height="4" fill="#2dd4bf"/>
    </g>

    <!-- Mechanical Keyboard + RGB Strip + Mouse -->
    <rect x="640" y="172" width="84" height="14" rx="2" fill="#1e293b"/>
    <rect x="642" y="185" width="80" height="2" fill="#2dd4bf" opacity="0.65"/>
    <g fill="#475569">
      <rect x="644" y="175" width="6" height="3"/><rect x="652" y="175" width="6" height="3"/><rect x="660" y="175" width="6" height="3"/>
      <rect x="668" y="175" width="6" height="3"/><rect x="676" y="175" width="6" height="3"/><rect x="684" y="175" width="6" height="3"/>
      <rect x="692" y="175" width="6" height="3"/><rect x="700" y="175" width="6" height="3"/><rect x="708" y="175" width="12" height="3"/>
      <rect x="644" y="180" width="10" height="3"/><rect x="656" y="180" width="40" height="3"/><rect x="698" y="180" width="10" height="3"/><rect x="710" y="180" width="10" height="3"/>
    </g>
    <rect x="732" y="175" width="10" height="12" rx="4" fill="#334155"/>
    <rect x="736" y="177" width="2" height="3" fill="#2dd4bf"/>

    <!-- Steaming Coffee Mug -->
    <g class="steam1" fill="#cbd5e1">
      <rect x="765" y="138" width="3" height="5"/>
      <rect x="768" y="132" width="3" height="6"/>
    </g>
    <g class="steam2" fill="#94a3b8">
      <rect x="773" y="139" width="3" height="5"/>
      <rect x="770" y="133" width="3" height="6"/>
    </g>
    <rect x="760" y="148" width="20" height="18" rx="2" fill="#f59e0b"/>
    <rect x="762" y="150" width="16" height="3" fill="#fef3c7"/>
    <rect x="780" y="151" width="5" height="3" fill="#f59e0b"/>
    <rect x="782" y="154" width="3" height="6" fill="#f59e0b"/>
    <rect x="780" y="160" width="5" height="3" fill="#f59e0b"/>

    <!-- Cozy Pixel Cat -->
    <rect x="802" y="133" width="5" height="6" fill="#232f46"/>
    <rect x="815" y="133" width="5" height="6" fill="#232f46"/>
    <rect x="803" y="135" width="3" height="3" fill="#f472b6" opacity="0.6"/>
    <rect x="816" y="135" width="3" height="3" fill="#f472b6" opacity="0.6"/>
    <rect x="800" y="139" width="22" height="14" rx="2" fill="#232f46"/>
    <rect x="798" y="151" width="26" height="17" rx="3" fill="#1e293b"/>
    <rect x="802" y="151" width="18" height="2" fill="#2dd4bf"/>
    <rect x="824" y="160" width="8" height="4" fill="#1e293b"/>
    <rect x="829" y="150" width="4" height="12" fill="#232f46"/>
    <g class="cat-eye" fill="#fbbf24">
      <rect x="804" y="144" width="4" height="4"/>
      <rect x="814" y="144" width="4" height="4"/>
    </g>
    <rect x="810" y="148" width="2" height="2" fill="#f472b6"/>

    <rect x="524.5" y="18.5" width="335" height="195" rx="12" stroke="#222d3f" fill="none"/>
  </g>
</svg>`;
}

function buildStatsSvg(data) {
  const { publicRepos, totalStars, totalContributions, longestStreak, activeDays, topLanguages } = data;
  const fmt = (n) => Number(n || 0).toLocaleString("en-US");

  const rowGap = topLanguages.length <= 4 ? 32 : 26;
  const startY = topLanguages.length <= 4 ? 72 : 66;
  const langRows = topLanguages
    .map((lang, i) => {
      const y = startY + i * rowGap;
      const barX = 132;
      const barW = 224;
      const fillW = Math.max(6, Math.round((lang.pct / 100) * barW));
      return `
      <circle cx="24" cy="${y - 4}" r="4" fill="${lang.color}"/>
      <text x="36" y="${y}" class="sans" font-size="13" font-weight="500" fill="#e2e8f0">${esc(lang.name)}</text>
      <rect x="${barX}" y="${y - 9}" width="${barW}" height="8" rx="4" fill="#1a2230"/>
      <rect x="${barX}" y="${y - 9}" width="${fillW}" height="8" rx="4" fill="${lang.color}"/>
      <text x="410" y="${y}" text-anchor="end" class="mono" font-size="12" fill="#94a3b8">${lang.pct.toFixed(1)}%</text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="206" viewBox="0 0 880 206" fill="none" role="img" aria-label="GitHub Overview and Top Languages">
  <defs>
    <linearGradient id="accentLine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#2dd4bf"/>
      <stop offset="50%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#fbbf24"/>
    </linearGradient>
    <style>
      .sans { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif; }
      .mono { font-family: 'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    </style>
  </defs>

  <!-- LEFT CARD: GitHub Overview -->
  <g>
    <rect x="0.5" y="0.5" width="431" height="205" rx="14" fill="#0f141c" stroke="#212836"/>
    <text x="22" y="32" class="sans" font-size="14.5" font-weight="700" fill="#f0f6fc">GitHub Overview</text>

    <rect x="332" y="16" width="78" height="22" rx="11" fill="#102521" stroke="#164e44"/>
    <circle cx="344" cy="27" r="3.5" fill="#2dd4bf"/>
    <text x="353" y="31" class="mono" font-size="10.5" font-weight="600" fill="#5eead4">LIVE · 1Y</text>

    <!-- Tile 1: Contributions -->
    <rect x="20" y="48" width="190" height="64" rx="10" fill="#151c27" stroke="#222d3f"/>
    <g transform="translate(34, 65)" stroke="#2dd4bf" stroke-width="1.8" stroke-linecap="round">
      <circle cx="7" cy="7" r="3.5" fill="none"/>
      <line x1="0" y1="7" x2="3.5" y2="7"/>
      <line x1="10.5" y1="7" x2="14" y2="7"/>
    </g>
    <text x="56" y="78" class="sans" font-size="21" font-weight="700" fill="#f8fafc">${fmt(totalContributions)}</text>
    <text x="34" y="99" class="sans" font-size="11.5" fill="#8b949e">Contributions (1Y)</text>

    <!-- Tile 2: Public Repos -->
    <rect x="222" y="48" width="190" height="64" rx="10" fill="#151c27" stroke="#222d3f"/>
    <g transform="translate(236, 65)" stroke="#38bdf8" stroke-width="1.7" fill="none">
      <rect x="1.5" y="1" width="11" height="13" rx="2"/>
      <line x1="4.5" y1="5" x2="9.5" y2="5"/>
      <line x1="4.5" y1="9" x2="8.5" y2="9"/>
    </g>
    <text x="258" y="78" class="sans" font-size="21" font-weight="700" fill="#f8fafc">${fmt(publicRepos)}</text>
    <text x="236" y="99" class="sans" font-size="11.5" fill="#8b949e">Public Repos</text>

    <!-- Tile 3: Total Stars -->
    <rect x="20" y="122" width="190" height="64" rx="10" fill="#151c27" stroke="#222d3f"/>
    <path transform="translate(34, 139)" d="M7 1l1.85 3.75 4.15.6-3 2.92.71 4.13L7 10.45 3.29 12.4 4 8.27 1 5.35l4.15-.6L7 1z" stroke="#fbbf24" stroke-width="1.5" fill="none" stroke-linejoin="round"/>
    <text x="56" y="152" class="sans" font-size="21" font-weight="700" fill="#f8fafc">${fmt(totalStars)}</text>
    <text x="34" y="173" class="sans" font-size="11.5" fill="#8b949e">Total Stars</text>

    <!-- Tile 4: Longest Streak -->
    <rect x="222" y="122" width="190" height="64" rx="10" fill="#151c27" stroke="#222d3f"/>
    <path transform="translate(236, 138)" d="M7.5 1C7.5 1 12 4.5 12 8.5a4.5 4.5 0 1 1-9 0c0-1.6.7-3.1 1.7-4.1.2 1.2 1 1.9 1.6 1.9.3-1.7 1.2-3.8 1.2-5.3z" stroke="#fb7185" stroke-width="1.6" fill="none" stroke-linejoin="round"/>
    <text x="258" y="152" class="sans" font-size="21" font-weight="700" fill="#f8fafc">${longestStreak}d</text>
    <text x="236" y="173" class="sans" font-size="11.5" fill="#8b949e">Longest Streak · ${activeDays}d active</text>

    <rect x="20" y="196" width="392" height="2.5" rx="1.25" fill="url(#accentLine)" opacity="0.85"/>
  </g>

  <!-- RIGHT CARD: Top Languages -->
  <g transform="translate(448, 0)">
    <rect x="0.5" y="0.5" width="431" height="205" rx="14" fill="#0f141c" stroke="#212836"/>
    <text x="22" y="32" class="sans" font-size="14.5" font-weight="700" fill="#f0f6fc">Top Languages</text>
    <text x="410" y="31" text-anchor="end" class="mono" font-size="11" fill="#64748b">filtered · top ${topLanguages.length}</text>
    ${langRows}
  </g>
</svg>`;
}

function buildActivitySvg(data) {
  const { weeks, totalContributions, updatedAt } = data;
  const chartL = 52;
  const chartR = 852;
  const chartT = 66;
  const chartB = 176;
  const chartW = chartR - chartL;
  const chartH = chartB - chartT;

  const counts = weeks.map((w) => w.count);
  const peakVal = Math.max(1, ...counts);
  const peakIdx = counts.indexOf(peakVal);
  const yMax = Math.max(4, Math.ceil(peakVal / 4) * 4);
  const yMid = Math.round(yMax / 2);

  const pts = weeks.map((w, i) => {
    const x = chartL + (weeks.length > 1 ? (i / (weeks.length - 1)) * chartW : 0);
    const y = chartB - (w.count / yMax) * chartH;
    return { x, y, count: w.count, date: w.startDate };
  });

  let lineD = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const tension = 0.22;
    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = Math.max(chartT, Math.min(chartB, p1.y + (p2.y - p0.y) * tension));
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = Math.max(chartT, Math.min(chartB, p2.y - (p3.y - p1.y) * tension));
    lineD += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }

  const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${chartB} L ${pts[0].x.toFixed(1)} ${chartB} Z`;

  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  let lastMonth = -1;
  const monthLabels = [];
  for (let i = 0; i < pts.length; i++) {
    const d = pts[i].date;
    if (!d) continue;
    const m = Number(d.slice(5, 7)) - 1;
    if (m !== lastMonth && (monthLabels.length === 0 || pts[i].x - monthLabels[monthLabels.length - 1].x > 46)) {
      monthLabels.push({ x: pts[i].x, label: monthNames[m] });
      lastMonth = m;
    }
  }

  const peakPt = pts[peakIdx] || pts[0];
  const badgeW = 92;
  const badgeX = Math.max(chartL, Math.min(chartR - badgeW, peakPt.x - badgeW / 2));
  const badgeY = Math.max(40, peakPt.y - 30);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="214" viewBox="0 0 880 214" fill="none" role="img" aria-label="Contribution Activity - 52 Weeks">
  <defs>
    <linearGradient id="lineStroke" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#f59e0b"/>
      <stop offset="50%" stop-color="#2dd4bf"/>
      <stop offset="100%" stop-color="#22c55e"/>
    </linearGradient>
    <linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#2dd4bf" stop-opacity="0.28"/>
      <stop offset="65%" stop-color="#06b6d4" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#0f141c" stop-opacity="0"/>
    </linearGradient>
    <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="2.5" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <style>
      .sans { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif; }
      .mono { font-family: 'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    </style>
  </defs>

  <rect x="0.5" y="0.5" width="879" height="213" rx="14" fill="#0f141c" stroke="#212836"/>

  <circle cx="24" cy="28" r="4" fill="#2dd4bf"/>
  <text x="36" y="33" class="sans" font-size="14.5" font-weight="700" fill="#f0f6fc">Contribution Activity · 52 Weeks</text>
  <text x="856" y="32" text-anchor="end" class="mono" font-size="11.5" fill="#64748b">${Number(totalContributions).toLocaleString("en-US")} commits · peak ${peakVal}/wk · updated ${updatedAt}</text>

  <line x1="${chartL}" y1="${chartT}" x2="${chartR}" y2="${chartT}" stroke="#1c2432" stroke-dasharray="3 4"/>
  <line x1="${chartL}" y1="${(chartT + chartB) / 2}" x2="${chartR}" y2="${(chartT + chartB) / 2}" stroke="#1c2432" stroke-dasharray="3 4"/>
  <line x1="${chartL}" y1="${chartB}" x2="${chartR}" y2="${chartB}" stroke="#232d3f"/>

  <text x="42" y="${chartT + 4}" text-anchor="end" class="mono" font-size="10.5" fill="#64748b">${yMax}</text>
  <text x="42" y="${(chartT + chartB) / 2 + 4}" text-anchor="end" class="mono" font-size="10.5" fill="#64748b">${yMid}</text>
  <text x="42" y="${chartB + 4}" text-anchor="end" class="mono" font-size="10.5" fill="#64748b">0</text>

  <path d="${areaD}" fill="url(#areaFill)"/>
  <path d="${lineD}" stroke="url(#lineStroke)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" filter="url(#glow)"/>

  <circle cx="${peakPt.x.toFixed(1)}" cy="${peakPt.y.toFixed(1)}" r="8" fill="#2dd4bf" opacity="0.22"/>
  <circle cx="${peakPt.x.toFixed(1)}" cy="${peakPt.y.toFixed(1)}" r="4" fill="#0f141c" stroke="#2dd4bf" stroke-width="2.2"/>
  <rect x="${badgeX.toFixed(1)}" y="${badgeY.toFixed(1)}" width="${badgeW}" height="20" rx="10" fill="#102521" stroke="#2dd4bf" stroke-width="1"/>
  <text x="${(badgeX + badgeW / 2).toFixed(1)}" y="${(badgeY + 13.5).toFixed(1)}" text-anchor="middle" class="mono" font-size="10" font-weight="700" fill="#5eead4">PEAK ${peakVal}/wk</text>

  ${monthLabels
    .map(
      (m) =>
        `<text x="${m.x.toFixed(1)}" y="196" text-anchor="middle" class="mono" font-size="10.5" fill="#64748b">${m.label}</text>`
    )
    .join("\n  ")}
</svg>`;
}

function buildStackSvg() {
  // No AI tools, No Next.js
  const row1Slugs = [
    "react",
    "angular",
    "tailwindcss",
    "javascript",
    "typescript",
    "vite",
    "redux",
    "python",
    "cplusplus",
    "nodedotjs",
    "express",
  ];
  const row2Slugs = [
    "springboot",
    "fastapi",
    "mongodb",
    "postgresql",
    "mysql",
    "redis",
    "docker",
    "git",
    "github",
    "postman",
    "cloudinary",
  ];

  const darkSafeColor = {
    postgresql: "#60A5FA",
    mysql: "#38BDF8",
    cloudinary: "#60A5FA",
    cplusplus: "#60A5FA",
  };

  const renderRow = (slugs, y) => {
    const gap = 12;
    let cursor = 0;
    const items = slugs
      .map((s) => (ICONS[s] ? { ...ICONS[s], color: darkSafeColor[s] || ICONS[s].color } : null))
      .filter(Boolean)
      .map((ic) => {
        const w = Math.round(42 + ic.label.length * 7.6 + 14);
        const item = { ...ic, x: cursor, w };
        cursor += w + gap;
        return item;
      });
    const trackW = cursor;
    const buildTrack = (offsetX) =>
      items
        .map(
          (it) => `
      <g transform="translate(${it.x + offsetX}, ${y})">
        <rect x="0" y="0" width="${it.w}" height="36" rx="9" fill="#151c27" stroke="#243044"/>
        <svg x="13" y="10" width="16" height="16" viewBox="0 0 24 24">
          <path d="${it.d}" fill="${it.color}"/>
        </svg>
        <text x="37" y="22.5" class="sans" font-size="12.5" font-weight="600" fill="#e2e8f0">${esc(it.label)}</text>
      </g>`
        )
        .join("");

    return { trackW, markup: buildTrack(0) + buildTrack(trackW) };
  };

  const r1 = renderRow(row1Slugs, 56);
  const r2 = renderRow(row2Slugs, 104);
  const totalTech = row1Slugs.length + row2Slugs.length;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="160" viewBox="0 0 880 160" fill="none" role="img" aria-label="Tech Stack">
  <defs>
    <linearGradient id="fadeMaskGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="black"/>
      <stop offset="6%" stop-color="white"/>
      <stop offset="94%" stop-color="white"/>
      <stop offset="100%" stop-color="black"/>
    </linearGradient>
    <mask id="edgeFade">
      <rect x="16" y="48" width="848" height="104" fill="url(#fadeMaskGrad)"/>
    </mask>
    <style>
      .sans { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif; }
      .mono { font-family: 'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
      @keyframes marqueeLeft {
        0% { transform: translateX(0px); }
        100% { transform: translateX(-${r1.trackW}px); }
      }
      @keyframes marqueeRight {
        0% { transform: translateX(-${r2.trackW}px); }
        100% { transform: translateX(0px); }
      }
      .track-left { animation: marqueeLeft 32s linear infinite; }
      .track-right { animation: marqueeRight 36s linear infinite; }
    </style>
  </defs>

  <rect x="0.5" y="0.5" width="879" height="159" rx="14" fill="#0f141c" stroke="#212836"/>

  <circle cx="24" cy="28" r="4" fill="#fbbf24"/>
  <text x="36" y="33" class="sans" font-size="14.5" font-weight="700" fill="#f0f6fc">Tech Stack</text>
  <text x="856" y="32" text-anchor="end" class="mono" font-size="11.5" fill="#64748b">${totalTech} technologies · official logos</text>

  <g mask="url(#edgeFade)">
    <g class="track-left">
      ${r1.markup}
    </g>
    <g class="track-right">
      ${r2.markup}
    </g>
  </g>
</svg>`;
}

async function main() {
  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  fs.writeFileSync(path.join(ASSETS_DIR, "hero.svg"), buildHeroSvg(), "utf8");
  fs.writeFileSync(path.join(ASSETS_DIR, "stack.svg"), buildStackSvg(), "utf8");

  console.log(`Fetching GitHub data for ${USERNAME}...`);
  const data = await fetchGitHubData();
  console.log(
    `Loaded: ${data.totalContributions} contributions, ${data.publicRepos} repos, longest streak ${data.longestStreak}d (${data.activeDays}d active)`
  );

  fs.writeFileSync(path.join(ASSETS_DIR, "stats.svg"), buildStatsSvg(data), "utf8");
  fs.writeFileSync(path.join(ASSETS_DIR, "activity.svg"), buildActivitySvg(data), "utf8");

  // Clean up bento.svg from v2
  const oldBento = path.join(ASSETS_DIR, "bento.svg");
  if (fs.existsSync(oldBento)) fs.unlinkSync(oldBento);

  console.log("Generated 4 SVGs in assets/");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
