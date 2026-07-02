'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { applyReadGuard, estimateHistoryTokens, estTokens } = require('../src/session/read_guard');

const READ_TOOL = 'read_file';
const NON_READ_TOOL = 'bash';

function manyLines(n, prefix = 'line') {
  return Array.from({ length: n }, (_, i) => `${prefix}-${i + 1}`).join('\n');
}

test('content under cap is passed through untouched', () => {
  const content = 'short content';
  const out = applyReadGuard({
    toolName: READ_TOOL, content, history: [], config: {}, fixedCap: 8000,
  });
  assert.equal(out.trimmed, false);
  assert.equal(out.content, content);
});

test('non-read tool over cap gets head/tail trim with legacy hint', () => {
  const content = 'A'.repeat(20000);
  const out = applyReadGuard({
    toolName: NON_READ_TOOL,
    content,
    history: [],
    config: { context: { detected_window: 32768, max_budget_pct: 70 } },
    fixedCap: 8000,
  });
  assert.equal(out.trimmed, true);
  assert.equal(out.reason, 'fixed-cap');
  // Should preserve head + tail bytes
  assert.match(out.content, /A{500}/);
  assert.match(out.content, /\d+ chars total/);
});

test('read tool over cap with low context pressure gets head/tail with re-read hint', () => {
  // 1500 lines of "source-NNN ..." padding ≈ 30k chars — well past the 8k fixedCap.
  const content = manyLines(1500, 'source-line-with-padding-text');
  const out = applyReadGuard({
    toolName: READ_TOOL,
    content,
    history: [{ role: 'user', content: 'tiny task' }],
    config: { context: { detected_window: 200000, max_budget_pct: 70 } },
    fixedCap: 8000,
  });
  assert.equal(out.trimmed, true);
  assert.equal(out.reason, 'fixed-cap-with-hint');
  assert.match(out.content, /re-read a smaller line range/);
});

test('read tool with high context pressure gets aggressive head-only trim', () => {
  const content = manyLines(2000, 'src');
  // Simulate a history that already consumed >70% of a 32k window.
  const heavy = 'X'.repeat(32768 * 4 * 0.8); // chars/4 ≈ 80% of window
  const out = applyReadGuard({
    toolName: READ_TOOL,
    content,
    history: [{ role: 'user', content: heavy }],
    config: { context: { detected_window: 32768, max_budget_pct: 70 } },
    fixedCap: 8000,
    headLines: 30,
  });
  assert.equal(out.trimmed, true);
  assert.equal(out.reason, 'context-pressure');
  assert.match(out.content, /\[READ-GUARD\] showing first 30 lines/);
  // The head should contain the first 30 of the file, not the tail
  assert.match(out.content, /^src-1\n/);
  assert.doesNotMatch(out.content, /src-1999/);
});

test('read tool whose file alone exceeds 50% of the window also triggers aggressive trim', () => {
  // Use a small window so a moderately large file alone exceeds 50%.
  const content = 'Z'.repeat(20000); // ~5000 tokens, single line
  const out = applyReadGuard({
    toolName: READ_TOOL,
    content,
    history: [],
    config: { context: { detected_window: 8192, max_budget_pct: 70 } },
    fixedCap: 8000,
    headLines: 30,
  });
  assert.equal(out.trimmed, true);
  assert.equal(out.reason, 'context-pressure');
  // This content is a single line, so line-count slicing alone cannot
  // shrink it — the output must still be bounded by the byte cap.
  assert.ok(out.content.length <= 8000 + 500, `output should be capped, got ${out.content.length} chars`);
});

test('single-line file far larger than the window is still capped (minified JSON regression)', () => {
  // Regression test: a real-world minified JSON file (e.g. an IPTV channel
  // list) can be tens of megabytes on exactly one line. `lines.slice(0, 30)`
  // on a 1-line array returns that whole line untouched, so line-count
  // trimming alone lets the entire file through. Reproduced with the
  // real bug: a 19.8MB single-line streams.json blew a request out to
  // 8.4M tokens and hard-failed every subsequent turn in the session.
  const content = '[' + 'x'.repeat(4_000_000) + ']'; // 1 line, ~4MB
  const out = applyReadGuard({
    toolName: READ_TOOL,
    content,
    history: [],
    config: { context: { detected_window: 100000, max_budget_pct: 70 } },
    fixedCap: 8000,
    headLines: 30,
  });
  assert.equal(out.trimmed, true);
  assert.equal(out.reason, 'context-pressure');
  assert.ok(
    out.content.length < 10000,
    `expected output well under 10k chars, got ${out.content.length} (input was ${content.length})`,
  );
  assert.match(out.content, /chars omitted from it/);
});

test('estimateHistoryTokens accounts for content + tool_calls arguments', () => {
  const history = [
    { role: 'user', content: 'abcd' }, // 4 chars → 1 token
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ function: { name: 'read_file', arguments: '{"path":"a"}' } }],
    },
  ];
  const total = estimateHistoryTokens(history);
  assert.ok(total >= 1);
  assert.equal(estTokens('abcd'), 1);
});

test('empty content returns trimmed=false and empty string', () => {
  const out = applyReadGuard({ toolName: READ_TOOL, content: '', history: [], config: {} });
  assert.equal(out.trimmed, false);
  assert.equal(out.content, '');
});
