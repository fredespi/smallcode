'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { EarlyStopDetector } = require('../src/governor/early_stop');

test('checkRepetition: detects an obvious single-phrase repeat', () => {
  const d = new EarlyStopDetector();
  const phrase = 'x'.repeat(60);
  let buffer = '';
  let stop = null;
  for (let i = 0; i < 20 && !stop; i++) {
    buffer += phrase;
    stop = d.checkRepetition(buffer);
  }
  assert.ok(stop, 'expected repetition to be detected');
  assert.equal(stop.reason, 'repetition_loop');
});

test('checkRepetition: regression — alternating two-phrase loop (real-world repro)', () => {
  // Reproduces a live failure: Gemma 4 alternated between two distinct
  // sentences ("Actually, I'll try to `curl` the stream URL." / "Wait,
  // I'll try to `curl` the stream URL.") for 4+ minutes and 8192 tokens
  // without the detector ever firing. Root cause: the default
  // repetitionWindowChars (200) was too small for any windowSize checked
  // (50/80/120) to reliably observe `repetitionThreshold` (3) full
  // repeats of an ~88-char alternating cycle — and 80/120 could never
  // fire at all, since windowSize * threshold (240, 360) exceeded the
  // 200-char tail the check ever looks at.
  const d = new EarlyStopDetector();
  const cycle = "Actually, I'll try to `curl` the stream URL.\n\n"
    + "Wait, I'll try to `curl` the stream URL.\n\n";

  let buffer = '';
  let stop = null;
  for (let i = 0; i < 40 && !stop; i++) {
    buffer += cycle;
    stop = d.checkRepetition(buffer);
  }

  assert.ok(stop, 'expected the alternating loop to be detected');
  assert.equal(stop.reason, 'repetition_loop');
  // Must fire well before the real incident's 8192-token / ~30KB blowup.
  assert.ok(buffer.length < 2000, `caught too late: buffer was ${buffer.length} chars`);
});

test('checkRepetition: does not false-positive on normal varied text', () => {
  const d = new EarlyStopDetector();
  const lines = [];
  for (let i = 0; i < 40; i++) {
    lines.push(`Reading file segment ${i}: the quick brown fox jumps over lazy dog number ${i * 7}.`);
  }
  const buffer = lines.join('\n');
  const stop = d.checkRepetition(buffer);
  assert.equal(stop, null);
});

test('checkRepetition: below the minimum buffer size returns null immediately', () => {
  const d = new EarlyStopDetector();
  assert.equal(d.checkRepetition('short'), null);
});

test('recordPatchResult: triggers patch_spiral after maxPatchFailures consecutive failures', () => {
  const d = new EarlyStopDetector({ maxPatchFailures: 3 });
  assert.equal(d.recordPatchResult('a.js', false, 'old', 'new'), null);
  assert.equal(d.recordPatchResult('a.js', false, 'old', 'new'), null);
  const stop = d.recordPatchResult('a.js', false, 'old', 'new');
  assert.ok(stop);
  assert.equal(stop.reason, 'patch_spiral');
});

test('recordPatchResult: a real success resets the failure count', () => {
  const d = new EarlyStopDetector({ maxPatchFailures: 3 });
  d.recordPatchResult('a.js', false, 'old', 'new');
  d.recordPatchResult('a.js', false, 'old', 'new');
  d.recordPatchResult('a.js', true, 'old', 'new');
  // Failure count was decremented, not reset to 0 — two more failures
  // should not immediately retrigger with maxPatchFailures=3.
  const stop = d.recordPatchResult('a.js', false, 'old', 'new');
  assert.equal(stop, null);
});

test('recordPatchResult: a no-op patch (old_str === new_str) counts as a failure', () => {
  const d = new EarlyStopDetector({ maxPatchFailures: 2 });
  assert.equal(d.recordPatchResult('a.js', true, 'same', 'same'), null);
  const stop = d.recordPatchResult('a.js', true, 'same', 'same');
  assert.ok(stop);
  assert.equal(stop.reason, 'patch_spiral');
});

test('checkGreeting: detects a greeting mid-task', () => {
  const d = new EarlyStopDetector();
  const stop = d.checkGreeting('Hello! How can I help you today?', true);
  assert.ok(stop);
  assert.equal(stop.reason, 'greeting_regression');
});

test('checkGreeting: ignores greetings when no tool calls happened this turn', () => {
  const d = new EarlyStopDetector();
  const stop = d.checkGreeting('Hello! How can I help you today?', false);
  assert.equal(stop, null);
});

test('checkGreeting: non-greeting content never triggers', () => {
  const d = new EarlyStopDetector();
  const stop = d.checkGreeting('I fixed the bug in index.js.', true);
  assert.equal(stop, null);
});

test('newTurn: resets patch failure and read-streak state', () => {
  const d = new EarlyStopDetector({ maxPatchFailures: 2 });
  d.recordPatchResult('a.js', false, 'old', 'new');
  d.recordReadTool('read_file', false);
  d.newTurn();
  // A single failure after reset should not trip a threshold of 2.
  assert.equal(d.recordPatchResult('a.js', false, 'old', 'new'), null);
});
