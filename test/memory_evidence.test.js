'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { MemoryStore, MemoryObject } = require('../bin/memory');
const { recordEvidence } = require('../src/memory/evidence');

function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smallcode-memory-test-'));
  return { dir, store: new MemoryStore(dir) };
}

// Matches exactly what the old buggy recordEvidence() produced on disk:
// a real MemoryObject (so save()/toJSON() work like any other record)
// with type = the whole summary object and title/content = undefined.
function malformedMemoryObject() {
  return new MemoryObject({
    id: 'bad1',
    type: { type: 'context', title: 'nested', content: 'nested' },
    title: undefined,
    content: undefined,
  });
}

test('MemoryStore.loadForTask: does not crash on a pre-existing malformed record', () => {
  // Reproduces a live crash: a record written by the old buggy
  // recordEvidence() (calling remember(wholeObject) against the
  // positional-arg local MemoryStore) ends up with type = an object,
  // title/content = undefined. loadForTask() used to call
  // obj.title.toLowerCase() unconditionally and crash the whole process
  // on the first task load after one such record existed.
  const { store } = tmpStore();
  store.objects.set('bad1', malformedMemoryObject());

  assert.doesNotThrow(() => store.loadForTask('fix the playlist bug'));
  assert.deepEqual(store.loadForTask('fix the playlist bug'), []);
});

test('MemoryStore.loadForTask: still matches well-formed records alongside a malformed one', () => {
  const { store } = tmpStore();
  store.objects.set('bad1', malformedMemoryObject());
  store.remember('gotcha', 'Playlist URLs need m3u_plus', 'Use type=m3u_plus in the query string.', {
    tags: ['playlist', 'iptv'],
  });

  const results = store.loadForTask('playlist url format');
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'Playlist URLs need m3u_plus');
});

test('recordEvidence: uses positional args for a 3+-arity remember (local MemoryStore shape)', () => {
  const calls = [];
  const fakeStore = {
    remember(type, title, content, opts) {
      calls.push({ type, title, content, opts });
      return { id: 'x' };
    },
  };
  const trace = {
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    prompt: 'fix the thing',
    steps: [{ type: 'tool_call', name: 'write_file', args: { path: 'a.js' }, result: 'ok' }],
  };

  recordEvidence(fakeStore, trace, {});

  assert.equal(calls.length, 1);
  // The bug: previously this would receive the *entire summary object* as
  // `type`, with `title`/`content` undefined. Assert the shape is correct.
  assert.equal(typeof calls[0].type, 'string');
  assert.equal(typeof calls[0].title, 'string');
  assert.equal(typeof calls[0].content, 'string');
});

test('recordEvidence: uses object form for a <3-arity remember (budget-aware-mcp shape)', () => {
  const calls = [];
  const fakeStore = {
    remember(obj) {
      calls.push(obj);
      return { id: 'x' };
    },
  };
  const trace = {
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    prompt: 'fix the thing',
    steps: [{ type: 'tool_call', name: 'write_file', args: { path: 'a.js' }, result: 'ok' }],
  };

  recordEvidence(fakeStore, trace, {});

  assert.equal(calls.length, 1);
  assert.equal(typeof calls[0], 'object');
  assert.equal(typeof calls[0].type, 'string');
  assert.equal(typeof calls[0].title, 'string');
});
