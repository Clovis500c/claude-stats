// Reads Claude Code transcripts (~/.claude/projects/**/*.jsonl) and computes
// usage stats. Transcripts need de-duplication to give honest numbers:
//  - one API response is written as several lines (one per content block),
//    each repeating the same usage → count each response id once;
//  - resumed/forked sessions copy earlier lines into a new file → count each
//    line uuid once;
//  - most "user" lines are tool results or system notices, not prompts.
// The card's messages and tokens skip that de-duplication on purpose, to match
// the Claude app's stats: every user/assistant line is a message, and every
// line's usage is summed (subagent lines included). The cost stays de-duplicated.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';

export function claudeDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

export function listTranscripts(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.jsonl')) out.push(p);
    }
  };
  walk(dir);
  return out;
}

const dayKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Text Claude Code injects as a "user" turn although nobody typed it.
const SYNTHETIC = /^(\[Request interrupted|This session is being continued|Caveat:|<(command-|local-command|task-notification|bash-))/;

function promptText(o) {
  const c = o.message?.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c) || c.some((b) => b.type === 'tool_result')) return null;
  return c.find((b) => b.type === 'text')?.text ?? '';
}

// The four token counts the card reads, nothing else.
export const slimUsage = (u) => ({
  input_tokens: u.input_tokens || 0,
  output_tokens: u.output_tokens || 0,
  cache_creation_input_tokens: u.cache_creation_input_tokens || 0,
  cache_read_input_tokens: u.cache_read_input_tokens || 0,
});

// ---- which repository a line was written in ---------------------------------

const repoNames = new Map(); // cwd → { name, github? }, the lookups touch the disk
const WORKTREE = /[\\/]\.claude[\\/]worktrees[\\/][^\\/]+.*$/; // Claude Code's own worktrees live inside the repository
const within = (p, dir) => { const r = path.relative(dir, p); return !r.startsWith('..') && !path.isAbsolute(r); };

// Folders whose name says nothing about a project: the home folder and above,
// temp folders, and app data or dot folders inside the home folder.
function anonymous(dir) {
  const home = os.homedir();
  // macOS reaches its temp folder through a link (/var → /private/var): match both spellings
  const tmp = [os.tmpdir()];
  try { tmp.push(fs.realpathSync(tmp[0])); } catch { /* no temp folder to resolve */ }
  if (within(home, dir) || tmp.some((t) => within(dir, t))) return true;
  return within(dir, home) && path.relative(home, dir).split(path.sep).some((s) => s.startsWith('.') || s === 'AppData' || s === 'Library');
}

// How Claude Code names a session's folder under projects/: its starting directory, flattened.
const projectKey = (dir) => dir.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();

// Name of the repository a working directory belongs to: the folder holding
// `.git`, found by walking up (a worktree counts for its main repository).
// Without git, the folder the session was started in (`project` is the name of
// its folder under projects/), else the directory itself. Null when no name
// would mean anything.
export const repoName = (cwd, project) => repoInfo(cwd, project)?.name ?? null;

// "owner/name" of the GitHub repository a git remote URL points to (https, ssh or scp form), else null.
export function githubSlug(url) {
  const m = /github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(url ?? '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

// GitHub repository a local repository is pushed to: its `origin` remote, else
// the first remote on GitHub. Read from .git/config, so nothing is run.
function githubRemote(root) {
  let config;
  try { config = fs.readFileSync(path.join(root, '.git', 'config'), 'utf8'); } catch { return null; }
  const remotes = [...config.matchAll(/^\[remote "([^"]+)"\]([^[]*)/gm)]
    .map(([, name, body]) => ({ name, slug: githubSlug(/^\s*url\s*=\s*(.+)$/m.exec(body)?.[1]) }))
    .filter((r) => r.slug);
  return (remotes.find((r) => r.name === 'origin') ?? remotes[0])?.slug ?? null;
}

// { name, github? } for a working directory, or null when no name would mean
// anything. `github` ("owner/name") is what lets the card tell a public
// repository from a private one; a folder without it is treated as private.
export function repoInfo(cwd, project = '') {
  if (!cwd) return null;
  const key = `${project}\n${cwd}`;
  if (repoNames.has(key)) return repoNames.get(key);
  const home = os.homedir();
  const start = path.resolve(cwd.replace(WORKTREE, ''));
  let root = null, started = null;
  for (let d = start; path.relative(home, d) && d !== path.dirname(d); d = path.dirname(d)) {
    const git = path.join(d, '.git');
    if (fs.existsSync(git)) {
      root = d;
      // a linked worktree's .git is a file pointing into the main repository
      try { root = /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]/m.exec(fs.readFileSync(git, 'utf8'))?.[1] ?? d; } catch { /* a folder: the repository itself */ }
      break;
    }
    if (projectKey(d) === project.toLowerCase()) started = d;
  }
  // a repository is named wherever it lives; a plain folder only when its name means something
  const dir = root ?? started ?? start;
  const name = ((root || !anonymous(dir)) && path.basename(dir)) || null;
  const github = name && root ? githubRemote(root) : null;
  const info = name ? (github ? { name, github } : { name }) : null;
  repoNames.set(key, info);
  return info;
}

// One file → compact records (timestamps in ms, no text). Kept per file so an
// unchanged transcript is never read again: see loadEvents' cache.
//   m message · l usage line · p prompt · r response line · t tool call
function parseTranscript(text, project) {
  const recs = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (!o.timestamp) continue;
    const ts = Date.parse(o.timestamp);
    if (Number.isNaN(ts)) continue;

    if ((o.type === 'user' || o.type === 'assistant') && !o.isSidechain) recs.push({ k: 'm', ts, s: o.sessionId });
    if (o.type === 'assistant' && o.message?.usage) {
      const l = { k: 'l', ts, model: o.message.model, usage: slimUsage(o.message.usage) };
      // only what is known, so records survive a JSON round trip unchanged
      const repo = repoInfo(o.cwd, project);
      if (repo) l.repo = repo.name;
      if (repo?.github) l.gh = repo.github;
      recs.push(l);
    }
    if (o.isSidechain && o.type !== 'assistant') continue; // subagent prompts are not the user's
    if (o.type === 'user' && !o.isMeta && o.uuid) {
      const t = promptText(o);
      if (t != null && !SYNTHETIC.test(t.trimStart())) recs.push({ k: 'p', id: o.uuid, ts, s: o.sessionId });
    } else if (o.type === 'assistant' && o.message?.id && o.message.usage) {
      for (const b of (o.isSidechain ? null : o.message.content) || []) {
        if (b.type === 'tool_use' && b.id) recs.push({ k: 't', id: b.id, ts, name: b.name });
      }
      const u = o.message.usage;
      recs.push({
        k: 'r', id: o.message.id, ts, s: o.sessionId, model: o.message.model, sc: !!o.isSidechain,
        speed: u.speed, ws: u.server_tool_use?.web_search_requests,
        u: {
          input_tokens: u.input_tokens,
          output_tokens: u.output_tokens,
          cache_creation_input_tokens: u.cache_creation_input_tokens,
          cache_read_input_tokens: u.cache_read_input_tokens,
          w5: u.cache_creation?.ephemeral_5m_input_tokens,
          w1: u.cache_creation?.ephemeral_1h_input_tokens,
        },
      });
    }
  }
  return recs;
}

// Records of every file, in file order → the de-duplicated events.
function assemble(recs) {
  const prompts = new Map(); // uuid → prompt
  const responses = new Map(); // message id → response
  const tools = new Map(); // tool_use block id → call
  const messages = []; // every main-session user/assistant line
  const lines = []; // every assistant line's usage, subagents included
  for (const r of recs) {
    if (r.k === 'm') messages.push({ ts: new Date(r.ts), session: r.s });
    else if (r.k === 'l') lines.push({ ts: new Date(r.ts), model: r.model, usage: r.usage, ...(r.repo && { repo: r.repo }), ...(r.gh && { github: r.gh }) });
    else if (r.k === 'p') {
      if (!prompts.has(r.id)) prompts.set(r.id, { id: r.id, ts: new Date(r.ts), session: r.s });
    } else if (r.k === 't') {
      if (!tools.has(r.id)) tools.set(r.id, { id: r.id, ts: new Date(r.ts), name: r.name });
    } else if (r.k === 'r') {
      const prev = responses.get(r.id);
      // Streaming lines can carry partial counts; keep the largest of each.
      const max = (a, b) => (a == null && b == null ? undefined : Math.max(a || 0, b || 0));
      const pick = (k) => max(prev?.usage[k], r.u[k]) || 0;
      responses.set(r.id, {
        id: r.id,
        ts: prev?.ts ?? new Date(r.ts),
        session: r.s,
        model: r.model,
        sidechain: r.sc,
        speed: r.speed ?? prev?.speed,
        webSearches: max(prev?.webSearches, r.ws) || 0,
        usage: {
          input_tokens: pick('input_tokens'),
          output_tokens: pick('output_tokens'),
          cache_creation_input_tokens: pick('cache_creation_input_tokens'),
          cache_read_input_tokens: pick('cache_read_input_tokens'),
          // split of the cache writes by lifetime, when the transcript has it
          cache_write_5m: max(prev?.usage.cache_write_5m, r.u.w5),
          cache_write_1h: max(prev?.usage.cache_write_1h, r.u.w1),
        },
      });
    }
  }
  return { prompts: [...prompts.values()], responses: [...responses.values()], tools: [...tools.values()], messages, lines };
}

// Returns { prompts: [{id, ts, session}], responses: [{id, ts, session, model, usage, speed, webSearches, sidechain}], tools: [{id, ts, name}],
//           messages: [{ts, session}], lines: [{ts, model, usage, repo?, github?}] }
// The ids (line uuid, response id, tool_use id) let several computers' events be merged without double counting.
// Subagent (sidechain) responses are kept for the cost estimate but left out of the stats.
// messages and lines are the raw, app-style counts (see top of file).
// `cache` ({ [file]: { mtimeMs, size, recs } }) is filled in as files are read and
// updated in place: a file whose mtime and size are unchanged is not parsed again.
// `stats.changed` counts the files parsed or dropped, so callers know when to save the cache.
export function loadEvents(dir = path.join(claudeDir(), 'projects'), cache = {}, stats = {}) {
  stats.changed = 0;
  const seen = new Set();
  const recs = [];
  for (const file of listTranscripts(dir)) {
    let st;
    try { st = fs.statSync(file); } catch { continue; }
    let hit = cache[file];
    if (!hit || hit.mtimeMs !== st.mtimeMs || hit.size !== st.size) {
      let text;
      try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
      // projects/<session's starting directory, flattened>/…/<file>.jsonl
      hit = cache[file] = { mtimeMs: st.mtimeMs, size: st.size, recs: parseTranscript(text, path.relative(dir, file).split(path.sep)[0]) };
      stats.changed++;
    }
    seen.add(file);
    for (const r of hit.recs) recs.push(r);
  }
  for (const file of Object.keys(cache)) {
    if (seen.has(file)) continue;
    delete cache[file];
    stats.changed++;
  }
  return assemble(recs);
}

// The parse cache lives on this computer only (never in the synced folder).
// Bump the version whenever the records change shape: older caches are read again.
const CACHE_VERSION = 3; // 2: usage lines carry their repository · 3: and its GitHub remote

export function readCache(file, dir) {
  try {
    const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)));
    return data.version === CACHE_VERSION && data.dir === dir ? data.files : {};
  } catch { return {}; }
}

export function writeCache(file, dir, files) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify({ version: CACHE_VERSION, dir, files })));
  fs.renameSync(tmp, file);
}

const RANGES = { all: Infinity, '30d': 30, '7d': 7 };

// Longest run of consecutive calendar days found in a set of day keys.
function longestStreak(dayKeys) {
  const days = [...dayKeys].sort();
  let best = 0, run = 0, prev = null;
  for (const k of days) {
    const d = new Date(`${k}T12:00:00`);
    run = prev && Math.round((d - prev) / 86400000) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return best;
}

const toolName = (n) => (n?.startsWith('mcp__') ? n.split('__').slice(2).join('__') || n : n);

// messages and lines default to prompts and responses for callers that only have those.
export function aggregate({ prompts, responses, tools = [], messages = prompts, lines = responses }, range = 'all') {
  const days = RANGES[range] ?? Infinity;
  const since = days === Infinity ? 0 : Date.now() - days * 86400000;
  const P = prompts.filter((e) => e.ts.getTime() >= since);
  const R = responses.filter((e) => !e.sidechain && e.ts.getTime() >= since);
  const T = tools.filter((e) => e.ts.getTime() >= since);
  const M = messages.filter((e) => e.ts.getTime() >= since);
  const L = lines.filter((e) => e.ts.getTime() >= since);

  const sessions = new Set();
  const activeDays = new Set();
  for (const e of P) {
    sessions.add(e.session);
    activeDays.add(dayKey(e.ts));
  }
  // Peak hour like the Claude app: the hour most sessions start at.
  const starts = new Map();
  for (const e of M) {
    sessions.add(e.session);
    if (!(starts.get(e.session) <= e.ts)) starts.set(e.session, e.ts);
  }
  const hours = new Array(24).fill(0);
  for (const d of starts.values()) hours[d.getHours()]++;

  const tokens = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  const models = new Map();
  const repos = new Map(); // repository → tokens processed there
  for (const e of R) {
    sessions.add(e.session);
    activeDays.add(dayKey(e.ts));
  }
  for (const e of L) {
    const u = e.usage;
    tokens.input += u.input_tokens || 0;
    tokens.output += u.output_tokens || 0;
    tokens.cacheWrite += u.cache_creation_input_tokens || 0;
    tokens.cacheRead += u.cache_read_input_tokens || 0;
    if (e.model && !e.model.startsWith('<')) models.set(e.model, (models.get(e.model) || 0) + (u.output_tokens || 0));
    if (e.repo) {
      const k = e.repo.toLowerCase(); // the same folder can be spelled two ways on a case-insensitive disk
      const r = repos.get(k) || repos.set(k, { repo: e.repo, tokens: 0 }).get(k);
      if (e.github && !r.github) r.github = e.github; // known as soon as one line has it (a remote added later, another computer)
      r.tokens += (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    }
  }

  const toolCounts = new Map();
  for (const e of T) {
    const n = toolName(e.name);
    toolCounts.set(n, (toolCounts.get(n) || 0) + 1);
  }
  const byModel = [...models.entries()].sort((a, b) => b[1] - a[1]);

  return {
    range,
    toolCalls: T.length,
    topTools: [...toolCounts.entries()].sort((a, b) => b[1] - a[1]),
    models: byModel.map(([model, output]) => ({ model, output })),
    repos: [...repos.values()].sort((a, b) => b.tokens - a.tokens),
    longestStreak: longestStreak(activeDays),
    sessions: sessions.size,
    prompts: P.length,
    messages: M.length,
    responses: R.length,
    tokens,
    tokensTotal: tokens.input + tokens.output + tokens.cacheWrite + tokens.cacheRead,
    activeDays: activeDays.size,
    peakHour: starts.size ? hours.indexOf(Math.max(...hours)) : null, // hour most sessions start at
    favoriteModel: byModel[0]?.[0] ?? null, // most output
  };
}

// Prompts per local day, for the heatmap (always the full history).
export function dailyCounts({ prompts }) {
  const map = new Map();
  for (const e of prompts) {
    const k = dayKey(e.ts);
    map.set(k, (map.get(k) || 0) + 1);
  }
  return map;
}

export { dayKey };
