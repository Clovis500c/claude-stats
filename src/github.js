// Uploads files to a GitHub repo through the REST contents API.
// Auth: $GITHUB_TOKEN, else the token of the GitHub CLI (`gh auth token`).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export function getToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    throw new Error('No GitHub token. Run `gh auth login` or set GITHUB_TOKEN.');
  }
}

async function api(token, method, url, body) {
  const res = await fetch(`https://api.github.com${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'claude-stats',
    },
    body: body && JSON.stringify(body),
  });
  if (res.status === 404 && method === 'GET') return null;
  if (!res.ok) throw new Error(`GitHub ${method} ${url} → ${res.status} ${await res.text()}`);
  return res.json();
}

// Which of these "owner/name" repositories are public on GitHub.
// Returns { open: Set of lower-cased slugs, failed: [{ slug, reason }] }. A
// repository that is private, deleted or could not be checked is never in
// `open`: when in doubt, a name stays off a public card.
// `token` is optional: it only raises the rate limit (60 requests an hour without one).
export async function publicRepos(slugs, token, fetchFn = fetch) {
  const open = new Set(), failed = [];
  await Promise.all([...new Set(slugs.map((s) => s.toLowerCase()))].map(async (slug) => {
    try {
      const res = await fetchFn(`https://api.github.com/repos/${slug.split('/').map(encodeURIComponent).join('/')}`, {
        headers: { ...(token && { Authorization: `Bearer ${token}` }), Accept: 'application/vnd.github+json', 'User-Agent': 'claude-stats' },
        signal: AbortSignal.timeout(10e3),
      });
      if (res.status === 404) return; // private (seen without access) or gone
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      if ((await res.json()).private === false) open.add(slug);
    } catch (e) {
      failed.push({ slug, reason: e.message });
    }
  }));
  return { open, failed };
}

export async function currentUser(token) {
  return (await api(token, 'GET', '/user')).login;
}

const blobSha = (buf) => createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

// Returns true when the file changed and a commit was made.
export async function putFile(token, repo, filePath, content, { branch, message } = {}) {
  const buf = Buffer.from(content);
  const q = branch ? `?ref=${encodeURIComponent(branch)}` : '';
  const url = `/repos/${repo}/contents/${filePath.split('/').map(encodeURIComponent).join('/')}`;
  const existing = await api(token, 'GET', `${url}${q}`);
  if (existing && existing.sha === blobSha(buf)) return false;
  await api(token, 'PUT', url, {
    message: message || `chore: update ${filePath}`,
    content: buf.toString('base64'),
    sha: existing?.sha,
    branch,
  });
  return true;
}
