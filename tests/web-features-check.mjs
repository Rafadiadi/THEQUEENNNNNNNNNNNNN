import assert from 'node:assert/strict';
import { ChessClock, TIME_PRESETS, formatClock, normalizeTimeControl } from '../web/src/lib/clock.ts';
import { buildYouTubeEmbedUrl, parseYouTubeInput } from '../web/src/lib/music.ts';

// 1. Time control presets, custom clamping, and clock formatting
assert.ok(TIME_PRESETS.some(p => p.id === 'none'));
assert.ok(TIME_PRESETS.some(p => p.id === '3+2'));
assert.equal(normalizeTimeControl({ mode: 'none' }).label, 'Tanpa waktu');
assert.equal(normalizeTimeControl({ mode: 'timed', id: '15+10' }).label, 'Rapid 15 + 10');
assert.deepEqual(
  normalizeTimeControl({ mode: 'custom', minutes: 7, increment: 5 }),
  { mode: 'custom', id: 'custom-7+5', minutes: 7, increment: 5, label: 'Custom 7 + 5' },
);
assert.equal(formatClock(600000), '10:00');
assert.equal(formatClock(19500), '00:19.5');
assert.equal(formatClock(3661000), '1:01:01');

// 2. ChessClock ticking, increment on move, pause/resume, snapshot/restore, and flag timeout
let nowMs = 1000;
let flaggedSide = null;
const clock = new ChessClock({
  now: () => nowMs,
  onFlag: loser => { flaggedSide = loser; },
});
clock.reset({ mode: 'custom', minutes: 1, increment: 5 });
clock.start('w');
nowMs += 10000;
clock.onMove('w', 'b');
assert.equal(clock.remaining.w, 55000, 'white spent 10s and gained 5s increment');
assert.equal(clock.active, 'b');

nowMs += 20000;
clock.pause();
assert.equal(clock.remaining.b, 40000);
const snap = clock.snapshot();
const restored = new ChessClock({ now: () => nowMs, onFlag: loser => { flaggedSide = loser; } });
restored.restore(snap);
assert.equal(restored.remaining.w, 55000);
assert.equal(restored.remaining.b, 40000);
restored.resume('b');
nowMs += 45000;
restored.tick();
assert.equal(flaggedSide, 'b', 'black flagged on timeout');
assert.equal(restored.remaining.b, 0);
clock.stopTimer();
restored.stopTimer();

// 3. YouTube URL parser & embed URL builder
assert.deepEqual(parseYouTubeInput('https://www.youtube.com/watch?v=jfKfPfyJRdk'), { videoId: 'jfKfPfyJRdk', listId: null });
assert.deepEqual(parseYouTubeInput('https://youtu.be/4Tr0otuiQuU?t=42'), { videoId: '4Tr0otuiQuU', listId: null });
assert.deepEqual(parseYouTubeInput('https://music.youtube.com/watch?v=jfKfPfyJRdk&list=PL1234567890ab'), { videoId: 'jfKfPfyJRdk', listId: 'PL1234567890ab' });
assert.deepEqual(parseYouTubeInput('https://www.youtube.com/playlist?list=PL1234567890ab'), { videoId: null, listId: 'PL1234567890ab' });
assert.equal(parseYouTubeInput('https://example.com/not-youtube'), null);
assert.match(buildYouTubeEmbedUrl({ videoId: 'jfKfPfyJRdk' }), /^https:\/\/www\.youtube-nocookie\.com\/embed\/jfKfPfyJRdk\?/);
assert.match(buildYouTubeEmbedUrl({ listId: 'PL1234567890ab' }), /embed\/videoseries\?.*listType=playlist/);

console.log('PASS: TypeScript ChessClock (presets, custom, increment, timeout) and YouTube music parser verified.');
