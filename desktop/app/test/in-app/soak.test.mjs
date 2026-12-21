// Milestone M5 soak: the mock's HLS stream plays in the app's window (hls.js with its
// worker file, through the media proxy of the main process) for `soakSeconds` (default
// 120), looping the 60-second clip, while the main process's event-loop delay is
// recorded. The plan's gate: p99 under 50 ms, the worker running, no decode error.
// The figures go to <outputDir>/soak.json. Runs inside the app with --jfox-mock.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { debugAction, debugPage, ensureMockSource, inPage, parameters, shell, sleep, writeOutput } from './helpers.mjs';

const seconds = Number(parameters.soakSeconds ?? 120);

describe('HLS soak in the window', { skip: seconds <= 0 ? 'soakSeconds is 0' : false }, () => {
  test(seconds + ' s of the mock HLS stream: event-loop delay p99 < 50 ms, worker running, no decode error', { timeout: (seconds + 120) * 1000 }, async () => {
    const page = await debugPage();
    await ensureMockSource(page);
    // The soak measures the shell, not the mock's signature expiry: signed addresses and
    // key addresses live for an hour here (the default of 60 s is tested in the core's M4 suite).
    await shell.mock.control('POST', '/state', { streamTtlSeconds: 3600, keyTtlSeconds: 3600 });
    const streams = await debugAction(page, 'streams', { source: 'jfoxmock', workId: 'm107', chapterId: '_' });
    assert.ok(!streams.__error, JSON.stringify(streams.__error));
    const started = await debugAction(page, 'play', { index: '0', loop: 'true' });
    assert.deepEqual([started.format, started.engine], ['hls', 'hls.js']);

    // Let playback start, then measure from a clean histogram.
    const warm = Date.now();
    while ((await inPage(page, 'window.jfoxDebug.player().currentTime')) < 1) {
      if (Date.now() - warm > 30_000) throw new Error('playback did not start');
      await sleep(200);
    }
    shell.eventLoop.reset();
    const samples = [];
    const begin = Date.now();
    const memoryStart = process.memoryUsage().rss;
    while (Date.now() - begin < seconds * 1000) {
      await sleep(5000);
      const player = await inPage(page, 'window.jfoxDebug.player()');
      const loop = shell.eventLoop.stats();
      samples.push({
        t: Math.round((Date.now() - begin) / 1000),
        currentTime: player.currentTime,
        loops: player.loops,
        frames: player.totalVideoFrames,
        dropped: player.droppedVideoFrames,
        corrupted: player.corruptedVideoFrames,
        level: player.level,
        paused: player.paused,
        errors: player.hlsErrors.length,
        mediaError: player.mediaError,
        loopP99Ms: loop.p99Ms,
        loopMaxMs: loop.maxMs,
      });
    }
    const loop = shell.eventLoop.stats();
    const player = await inPage(page, 'window.jfoxDebug.player()');
    const runtime = await debugAction(page, 'refreshRuntime');
    await debugAction(page, 'stop');
    const report = {
      at: new Date().toISOString(),
      seconds,
      stream: 'mock m107, HLS master (360p/720p, AES-128) through /api/v1/media/<token>, hls.js 1.7.5 with workerPath',
      window: shell.background ? 'hidden test window (backgroundThrottling off)' : 'visible window',
      eventLoop: loop,
      gate: { p99UnderMs: 50, pass: loop.p99Ms < 50 },
      player: {
        totalVideoFrames: player.totalVideoFrames,
        droppedVideoFrames: player.droppedVideoFrames,
        corruptedVideoFrames: player.corruptedVideoFrames,
        loops: player.loops,
        worker: player.worker,
        workerLog: player.workerLog,
        levels: player.levels,
        hlsErrors: player.hlsErrors,
        hlsMessages: player.hlsMessages,
        mediaError: player.mediaError,
      },
      mainProcess: { rssMbStart: Math.round(memoryStart / 1048576), rssMbEnd: Math.round(process.memoryUsage().rss / 1048576), heapUsedMb: runtime?.memoryMb?.heapUsed },
      samples,
    };
    const file = writeOutput('soak.json', report);
    console.log('# soak: ' + seconds + ' s, event-loop delay p50 ' + loop.p50Ms + ' ms, p99 ' + loop.p99Ms + ' ms, max ' + loop.maxMs + ' ms; ' + player.totalVideoFrames + ' frames decoded, ' + player.droppedVideoFrames + ' dropped, ' + player.corruptedVideoFrames + ' corrupted; ' + player.loops + ' loops; worker ' + player.worker + ' -> ' + file);

    assert.ok(loop.samples > seconds * 50, 'the histogram sampled the whole soak');
    assert.ok(loop.p99Ms < 50, 'event-loop delay p99 ' + loop.p99Ms + ' ms');
    assert.equal(player.worker, 'file', JSON.stringify(player.workerLog));
    assert.equal(player.mediaError, null);
    assert.deepEqual(player.hlsErrors.filter((error) => error.fatal), []);
    assert.equal(player.corruptedVideoFrames, 0);
    // 25 frames a second; allow for start-up and the seek at every loop.
    assert.ok(player.totalVideoFrames > seconds * 25 * 0.8, 'frames decoded: ' + player.totalVideoFrames);
    assert.ok(player.loops >= Math.floor(seconds / 60) - 1, 'the clip looped: ' + player.loops);
    // Playback never stalled for a whole sample interval.
    for (let index = 1; index < samples.length; index++) assert.ok(samples[index].frames > samples[index - 1].frames, 'frames advanced between ' + samples[index - 1].t + ' s and ' + samples[index].t + ' s');
  });
});
