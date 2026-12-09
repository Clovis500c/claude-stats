import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicRepos } from '../src/github.js';

// A fake GitHub: answers by repository, and records what it was asked.
function github(answers) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization });
    const a = answers[url.replace('https://api.github.com/repos/', '')];
    if (a instanceof Error) throw a;
    return { status: a?.status ?? 404, ok: (a?.status ?? 404) < 300, json: async () => a?.body };
  };
  return { fetchFn, calls };
}

test('only repositories GitHub says are public are open', async () => {
  const { fetchFn, calls } = github({
    'octo/public': { status: 200, body: { private: false } },
    'octo/private': { status: 200, body: { private: true } }, // the token can see it, visitors cannot
    'octo/odd': { status: 200, body: {} }, // no answer either way: stays closed
  });
  const { open, failed } = await publicRepos(['Octo/Public', 'octo/private', 'octo/odd', 'octo/gone', 'octo/public'], 'tok', fetchFn);
  assert.deepEqual([...open], ['octo/public']);
  assert.deepEqual(failed, []);
  assert.equal(calls.length, 4); // the same repository is asked once
  assert.equal(calls[0].auth, 'Bearer tok');
});

test('a repository that could not be checked stays closed and is reported', async () => {
  const { fetchFn, calls } = github({
    'octo/limited': { status: 403, body: { message: 'rate limit' } },
    'octo/offline': new Error('fetch failed'),
    'octo/public': { status: 200, body: { private: false } },
  });
  const { open, failed } = await publicRepos(['octo/limited', 'octo/offline', 'octo/public'], undefined, fetchFn);
  assert.deepEqual([...open], ['octo/public']);
  assert.deepEqual(failed.map((f) => f.slug).sort(), ['octo/limited', 'octo/offline']);
  assert.equal(calls[0].auth, undefined); // works without a token
});

test('nothing to check asks nothing', async () => {
  const { fetchFn, calls } = github({});
  assert.deepEqual(await publicRepos([], 'tok', fetchFn), { open: new Set(), failed: [] });
  assert.equal(calls.length, 0);
});
