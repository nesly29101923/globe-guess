// Sound loading: nothing at launch, then a few players at a time, with the menu's taps ready first.
const mockMade: { source: string; volume: number; play: jest.Mock; pause: jest.Mock; seekTo: jest.Mock }[] = [];

jest.mock('react-native', () => ({ AppState: { addEventListener: () => {} } }), { virtual: true });
jest.mock('expo-audio', () => ({
  setAudioModeAsync: async () => {},
  createAudioPlayer: (source: string) => {
    const p = { source, volume: 1, play: jest.fn(), pause: jest.fn(), seekTo: jest.fn(async () => {}) };
    mockMade.push(p);
    return p;
  },
}));
jest.mock('../../../modules/other-audio', () => ({ onOtherAudioChange: () => {}, otherAudioPlaying: () => false }));
jest.mock('../../store/store', () => ({ useGame: { getState: () => ({ save: { settings: { sound: true, music: false } } }) } }));

let sfx: typeof import('../sfx');
const names = () => mockMade.map((p) => p.source);

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  mockMade.length = 0;
  sfx = require('../sfx');
});
afterEach(() => jest.useRealTimers());

test('launch makes no players', async () => {
  await sfx.startAudio();
  jest.runAllTimers();
  expect(mockMade).toHaveLength(0);
});

test('at most 3 players at a time, 48 in all, each kind with its own number and volume', () => {
  sfx.preloadSounds();
  let before = 0;
  while (true) {
    expect(mockMade.length - before).toBeLessThanOrEqual(3);
    before = mockMade.length;
    if (!jest.getTimerCount()) break;
    jest.advanceTimersToNextTimer();
  }
  expect(mockMade).toHaveLength(48);
  expect(names().filter((n) => n === 'pop')).toHaveLength(4);
  expect(mockMade.find((p) => p.source === 'tap')!.volume).toBe(0.6);
  expect(mockMade.find((p) => p.source === 'wrong')!.volume).toBe(0.8);
});

test('the first tap sounds straight away; a sound not loaded yet is skipped without an error', () => {
  sfx.preloadSounds();
  sfx.play('tap');
  expect(mockMade.filter((p) => p.source === 'tap' && p.play.mock.calls.length === 1)).toHaveLength(1);
  expect(() => sfx.play('fanfare')).not.toThrow();
  jest.runAllTimers();
  sfx.play('fanfare');
  expect(mockMade.find((p) => p.source === 'fanfare')!.play).toHaveBeenCalledTimes(1);
});

test('asking twice loads once', () => {
  sfx.preloadSounds();
  sfx.preloadSounds();
  jest.runAllTimers();
  expect(mockMade).toHaveLength(48);
});
