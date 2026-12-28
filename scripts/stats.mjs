// Draws dist/stats-dark.svg and dist/stats-light.svg from the GitHub API.
// Run by .github/workflows/profile-art.yml, so no outside stats service is needed.
import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const QUERY = `query($login: String!, $after: String) {
  user(login: $login) {
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
    repositories(first: 100, after: $after, privacy: PUBLIC, isFork: false, ownerAffiliations: OWNER) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes { languages(first: 10, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } } }
    }
  }
}`;

async function fetchPage(login, token, after) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: QUERY, variables: { login, after } }),
  });
  const body = await res.json();
  if (!res.ok || body.errors || !body.data?.user) {
    throw new Error(`GitHub API ${res.status}: ${JSON.stringify(body.errors ?? body)}`);
  }
  return body.data.user;
}

export function summarise(pages) {
  const calendar = pages[0].contributionsCollection.contributionCalendar;
  const days = calendar.weeks.flatMap((w) => w.contributionDays);

  let run = 0;
  let longest = 0;
  for (const d of days) {
    run = d.contributionCount > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  // A quiet "today" doesn't break the streak until the day is over.
  let i = days.length - 1;
  if (i >= 0 && days[i].contributionCount === 0) i--;
  let current = 0;
  while (i >= 0 && days[i].contributionCount > 0) {
    current++;
    i--;
  }

  const sizes = new Map();
  for (const repo of pages.flatMap((p) => p.repositories.nodes)) {
    for (const { size, node } of repo.languages.edges) {
      const entry = sizes.get(node.name) ?? { name: node.name, color: node.color ?? "#8b949e", size: 0 };
      entry.size += size;
      sizes.set(node.name, entry);
    }
  }
  const all = [...sizes.values()].sort((a, b) => b.size - a.size);
  const total = all.reduce((n, l) => n + l.size, 0) || 1;
  const languages = all.slice(0, 6).map((l) => ({ ...l, share: l.size / total }));
  const rest = 1 - languages.reduce((n, l) => n + l.share, 0);
  if (all.length > 6) languages.push({ name: "Other", color: "#8b949e", share: rest });

  return { total: calendar.totalContributions, current, longest, repos: pages[0].repositories.totalCount, languages };
}

const THEMES = {
  dark: { bg: "#0b0f14", border: "#1f2933", text: "#f4f7f9", muted: "#9aa7b4", accent: "#10b981" },
  light: { bg: "#f7faf9", border: "#d5dfdb", text: "#0d1512", muted: "#52606b", accent: "#047857" },
};
const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function draw(s, t) {
  const plural = (n) => `${n} ${n === 1 ? "day" : "days"}`;
  const figures = [
    [s.total.toLocaleString("en-US"), "contributions, last year"],
    [plural(s.current), "current streak"],
    [plural(s.longest), "longest, last year"],
    [String(s.repos), "public repositories"],
  ]
    .map(([value, label], i) => {
      const x = 48 + i * 232;
      return `<text x="${x}" y="78" class="n">${value}</text><text x="${x}" y="106" class="l">${label}</text>`;
    })
    .join("");

  let x = 48;
  const bar = s.languages
    .map((l) => {
      const w = l.share * 904;
      const rect = `<rect x="${x.toFixed(1)}" y="146" width="${w.toFixed(1)}" height="14" fill="${l.color}"/>`;
      x += w;
      return rect;
    })
    .join("");
  const legend = s.languages
    .map((l, i) => {
      const lx = 48 + (i % 4) * 232;
      const ly = 198 + Math.floor(i / 4) * 32;
      return `<circle cx="${lx + 6}" cy="${ly - 6}" r="6" fill="${l.color}"/><text x="${lx + 22}" y="${ly}" class="g">${escape(l.name)} <tspan class="p">${(l.share * 100).toFixed(1)}%</tspan></text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 256" role="img" aria-label="${s.total} contributions in the last year, ${plural(s.current)} current streak"><style>text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;fill:${t.text}}.n{font-size:34px;font-weight:700}.l{font-size:17px;fill:${t.muted}}.g{font-size:17px}.p{fill:${t.muted}}</style><clipPath id="b"><rect x="48" y="146" width="904" height="14" rx="7"/></clipPath><rect x=".75" y=".75" width="998.5" height="254.5" rx="18" fill="${t.bg}" stroke="${t.border}" stroke-width="1.5"/>${figures}<g clip-path="url(#b)">${bar}</g>${legend}</svg>\n`;
}

async function main() {
  const { GITHUB_TOKEN: token, GITHUB_LOGIN: login } = process.env;
  if (!token || !login) throw new Error("Set GITHUB_TOKEN and GITHUB_LOGIN");
  const pages = [];
  let after = null;
  do {
    const page = await fetchPage(login, token, after);
    pages.push(page);
    after = page.repositories.pageInfo.hasNextPage ? page.repositories.pageInfo.endCursor : null;
  } while (after);

  const stats = summarise(pages);
  await mkdir("dist", { recursive: true });
  for (const [name, theme] of Object.entries(THEMES)) {
    await writeFile(`dist/stats-${name}.svg`, draw(stats, theme));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
