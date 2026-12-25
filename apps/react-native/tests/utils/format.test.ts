import {
  displayUrl,
  formatBytes,
  formatClock,
  formatCount,
  formatDateTime,
  formatDay,
  formatDuration,
  formatElapsed,
  formatNodeId,
  formatProseDate,
  formatSpan,
  formatSpeed,
  formatTransfer,
  formatUptime,
  formatUsd,
  shortId,
  splitModelPath,
} from '@/utils/format';

const KB = 1024;
const MB = 1024 ** 2;
const GB = 1024 ** 3;

describe('formatBytes', () => {
  it('reads in base 1024, one decimal under 100 GB and none from 100', () => {
    expect(formatBytes(64 * KB)).toBe('64 KB');
    expect(formatBytes(228 * MB)).toBe('228 MB');
    expect(formatBytes(11.91 * GB)).toBe('11.9 GB');
    expect(formatBytes(412.3 * GB)).toBe('412 GB');
    expect(formatBytes(24 * GB)).toBe('24 GB');
    expect(formatBytes(99.97 * GB)).toBe('100 GB');
    expect(formatBytes(2.5 * 1024 * GB)).toBe('2.5 TB');
  });

  it('never shows MB with decimals or 1024 MB', () => {
    expect(formatBytes(1.84 * MB)).toBe('2 MB');
    expect(formatBytes(1023.9 * MB)).toBe('1 GB');
  });

  it('keeps small and empty sizes readable', () => {
    expect(formatBytes(0)).toBe('0 MB');
    expect(formatBytes(512)).toBe('1 KB');
  });

  it('says Unknown, and why, instead of an empty string', () => {
    expect(formatBytes(undefined)).toBe('Unknown');
    expect(formatBytes(null, { unknown: 'not reported' })).toBe('Unknown · not reported');
    expect(formatBytes(Number.NaN)).toBe('Unknown');
  });
});

describe('transfers', () => {
  it('writes the unit once, chosen by the total', () => {
    expect(formatTransfer(4.2 * GB, 11.9 * GB)).toBe('4.2 / 11.9 GB');
    expect(formatTransfer(9.1 * GB, 24 * GB)).toBe('9.1 / 24 GB');
    expect(formatTransfer(0, 228 * MB)).toBe('0 / 228 MB');
  });

  it('falls back to the done size without a total', () => {
    expect(formatTransfer(228 * MB, 0)).toBe('228 MB');
  });

  it('reads speeds per second', () => {
    expect(formatSpeed(58 * MB)).toBe('58 MB/s');
  });
});

describe('formatCount', () => {
  it('pluralises and groups thousands', () => {
    expect(formatCount(1, 'node')).toBe('1 node');
    expect(formatCount(14, 'node')).toBe('14 nodes');
    expect(formatCount(1204, 'file')).toBe('1,204 files');
    expect(formatCount(2, 'entry', 'entries')).toBe('2 entries');
    expect(formatCount(0, 'workflow')).toBe('0 workflows');
  });
});

describe('days and times', () => {
  const now = new Date(2026, 9, 25, 15, 0);

  it('uses day words in lists', () => {
    expect(formatDay(new Date(2026, 9, 25, 9, 0), now)).toBe('today');
    expect(formatDay(new Date(2026, 9, 24, 23, 59), now)).toBe('yesterday');
    expect(formatDay(new Date(2026, 9, 3), now)).toBe('Oct 3');
    expect(formatDay(new Date(2025, 9, 3), now)).toBe('Oct 3, 2025');
  });

  it('follows the device clock, 24 or 12 hours', () => {
    const time = new Date(2026, 9, 25, 14, 32);
    expect(formatClock(time, { hour12: false })).toBe('14:32');
    expect(formatClock(time, { hour12: true })).toBe('2:32 PM');
    expect(formatClock(new Date(2026, 9, 25, 0, 5), { hour12: true })).toBe('12:05 AM');
  });

  it('writes moments in details with the day and the time', () => {
    const options = { hour12: false };
    expect(formatDateTime(new Date(2026, 9, 25, 14, 32), now, options)).toBe('Today 14:32');
    expect(formatDateTime(new Date(2026, 9, 24, 9, 5), now, options)).toBe('Yesterday 09:05');
    expect(formatDateTime(new Date(2026, 9, 3, 14, 32), now, options)).toBe('Oct 3, 14:32');
    expect(formatDateTime(new Date(2025, 9, 3, 14, 32), now, options)).toBe('Oct 3, 2025, 14:32');
  });
});

describe('durations', () => {
  it('ticks a live clock as m:ss', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(7_900)).toBe('0:07');
    expect(formatElapsed(155_000)).toBe('2:35');
    expect(formatElapsed(3_723_000)).toBe('1:02:03');
  });

  it('says how long a finished step took', () => {
    expect(formatDuration(33)).toBe('<0.1 s');
    expect(formatDuration(400)).toBe('0.4 s');
    expect(formatDuration(6_433)).toBe('6.4 s');
    expect(formatDuration(41_200)).toBe('41 s');
    expect(formatDuration(125_000)).toBe('2:05');
    expect(formatDuration(3_723_000)).toBe('1 h 2 min');
  });

  it('writes long spans in hours and minutes', () => {
    expect(formatSpan(12 * 60_000)).toBe('12 min');
    expect(formatSpan((3 * 60 + 12) * 60_000)).toBe('3 h 12 min');
    expect(formatSpan(3 * 3_600_000)).toBe('3 h');
    expect(formatUptime(1000, (1000 + 3 * 3600 + 12 * 60) * 1000)).toBe('3 h 12 min');
  });
});

describe('formatUsd', () => {
  it('rounds to the cent and never shows a fake zero', () => {
    expect(formatUsd(0.42)).toBe('$0.42');
    expect(formatUsd(0.004)).toBe('<$0.01');
    expect(formatUsd(0)).toBe('$0.00');
  });
});

describe('ids', () => {
  it('shortens prompt ids and hashes to 8 characters', () => {
    expect(shortId('3f9c2e1a-7b4d-4c1e-9d2a-0f6b8e3c5a71')).toBe('3f9c2e1a');
    expect(shortId('a1b2c3')).toBe('a1b2c3');
  });

  it('writes node ids with a hash', () => {
    expect(formatNodeId('12')).toBe('#12');
  });
});

describe('displayUrl', () => {
  it('reads GitHub and Hugging Face pages as owner/repo', () => {
    expect(displayUrl('https://github.com/kijai/ComfyUI-KJNodes').short).toBe('kijai/ComfyUI-KJNodes');
    expect(displayUrl('https://github.com/kijai/ComfyUI-KJNodes.git').short).toBe('kijai/ComfyUI-KJNodes');
    expect(displayUrl('https://huggingface.co/Kijai/flux-fp8/blob/main/flux1-dev-fp8.safetensors').short).toBe(
      'Kijai/flux-fp8',
    );
  });

  it('drops the scheme, www., query and fragment elsewhere', () => {
    expect(displayUrl('https://www.example.com/files/model.safetensors?token=abc#top')).toEqual({
      host: 'example.com',
      path: '/files/model.safetensors',
      short: 'example.com/files/model.safetensors',
    });
    expect(displayUrl('https://civitai.com/models/12345?modelVersionId=678').short).toBe('civitai.com/models/12345');
  });

  it('returns anything that is not a URL unchanged', () => {
    expect(displayUrl('not a url')).toEqual({ host: 'not a url', path: '', short: 'not a url' });
  });
});

describe('splitModelPath', () => {
  it('splits the subfolder from the file and decodes escapes', () => {
    expect(splitModelPath('SDXL/juggernautXL_v9.safetensors')).toEqual({
      folder: 'SDXL/',
      base: 'juggernautXL_v9.safetensors',
    });
    expect(splitModelPath('SDXL%2Fmy%20model.safetensors')).toEqual({ folder: 'SDXL/', base: 'my model.safetensors' });
    expect(splitModelPath('flux\\ae.safetensors')).toEqual({ folder: 'flux\\', base: 'ae.safetensors' });
    expect(splitModelPath('ae.safetensors')).toEqual({ folder: '', base: 'ae.safetensors' });
  });
});

describe('formatProseDate', () => {
  test('a date in prose names the month and keeps the year, never ISO', () => {
    expect(formatProseDate('2026-08-23')).toBe('Aug 23, 2026');
    expect(formatProseDate(new Date(2025, 9, 3))).toBe('Oct 3, 2025');
    expect(formatProseDate('not a date')).toBe('not a date');
  });
});
