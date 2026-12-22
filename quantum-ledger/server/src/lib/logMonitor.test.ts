import assert from 'node:assert/strict';
import { splitCompleteLines } from './logMonitor';

// Complete lines consumed, blanks dropped, byte count = up to and including last '\n'.
{
  const { lines, consumedBytes } = splitCompleteLines(Buffer.from('a\n\nb\n'));
  assert.deepEqual(lines, ['a', 'b']);
  assert.equal(consumedBytes, 5); // 'a\n\nb\n'
}

// Unterminated trailing line is held back (not parsed, not counted).
{
  const { lines, consumedBytes } = splitCompleteLines(Buffer.from('done\nhalf-writ'));
  assert.deepEqual(lines, ['done']);
  assert.equal(consumedBytes, 5); // 'done\n'
}

// Nothing complete yet → consume nothing.
{
  const { lines, consumedBytes } = splitCompleteLines(Buffer.from('no newline yet'));
  assert.deepEqual(lines, []);
  assert.equal(consumedBytes, 0);
}

// Bytes that aren't valid UTF-8 don't shift the position.
assert.equal(splitCompleteLines(Buffer.from([0x61, 0xff, 0x0a, 0x62])).consumedBytes, 3);

console.log('logMonitor splitCompleteLines: ok');
