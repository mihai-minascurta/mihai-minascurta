// Reads public GitHub data with the GraphQL API and saves it to profile/data/github.json.
// Without GITHUB_TOKEN it prints a message and exits without an error (the cards then use sample data).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const config = JSON.parse(readFileSync(new URL("./config.json", import.meta.url), "utf8"));
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log("No GITHUB_TOKEN set: skipping fetch. The cards will use sample data.");
  process.exit(0);
}

const query = `
query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, first: 100) {
      totalCount
      nodes {
        name
        stargazerCount
        primaryLanguage { name }
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name } }
        }
      }
    }
    contributionsCollection {
      totalCommitContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
  }
}`;

const res = await fetch("https://api.github.com/graphql", {
  method: "POST",
  headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-cards" },
  body: JSON.stringify({ query, variables: { login: config.username } }),
});
const json = await res.json();
if (!res.ok || json.errors || !json.data?.user) {
  console.error("GitHub API error:", JSON.stringify(json.errors ?? json).slice(0, 500));
  process.exit(1);
}
const u = json.data.user;
const repos = u.repositories.nodes;

const langSizes = {};
const skip = new Set((config.languageExclude ?? []).map((n) => n.toLowerCase()));
for (const r of repos) { if (skip.has(r.name.toLowerCase())) continue; for (const e of r.languages.edges) langSizes[e.node.name] = (langSizes[e.node.name] ?? 0) + e.size; }

const data = {
  fetchedAt: new Date().toISOString(),
  username: config.username,
  followers: u.followers.totalCount,
  commits: u.contributionsCollection.totalCommitContributions,
  prs: u.pullRequests.totalCount,
  issues: u.issues.totalCount,
  stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
  repos: u.repositories.totalCount,
  languages: Object.entries(langSizes).map(([name, size]) => ({ name, size })).sort((a, b) => b.size - a.size),
  repoLanguage: Object.fromEntries(repos.map((r) => [r.name, r.primaryLanguage?.name ?? null])),
  calendar: {
    total: u.contributionsCollection.contributionCalendar.totalContributions,
    days: u.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays),
  },
};

mkdirSync(new URL("./data/", import.meta.url), { recursive: true });
writeFileSync(new URL("./data/github.json", import.meta.url), JSON.stringify(data, null, 2));
console.log(`Saved data for ${config.username}: ${data.commits} commits, ${data.repos} repos, ${data.calendar.total} contributions.`);
