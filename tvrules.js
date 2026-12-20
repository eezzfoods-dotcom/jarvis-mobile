// tvrules.js — what Jarvis may do to the Google TV. Model output is untrusted, so every TV line is checked here
// (and again in the Android app) before anything is sent. No DOM, so it can be tested with node.

export const TV_KEYS = ['VOLUME_UP', 'VOLUME_DOWN', 'MUTE', 'PLAY_PAUSE', 'PLAY', 'PAUSE', 'HOME', 'BACK', 'UP', 'DOWN', 'LEFT', 'RIGHT',
  'OK', 'NEXT', 'PREVIOUS', 'FAST_FORWARD', 'REWIND', 'CHANNEL_UP', 'CHANNEL_DOWN', 'SETTINGS', 'INPUT'];

// The TV opens the app that handles each link.
export const TV_APPS = {
  youtube: 'https://www.youtube.com', netflix: 'https://www.netflix.com/title', prime: 'https://app.primevideo.com',
  hotstar: 'https://www.hotstar.com', zee5: 'https://www.zee5.com', sonyliv: 'https://www.sonyliv.com',
  sunnxt: 'https://www.sunnxt.com', spotify: 'https://open.spotify.com', mxplayer: 'https://www.mxplayer.in' };

const name = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ALIASES = { primevideo: 'prime', amazonprime: 'prime', jiohotstar: 'hotstar', disneyhotstar: 'hotstar', mx: 'mxplayer', sun: 'sunnxt', sony: 'sonyliv' };

/** A TV line's JSON → the command for the app, or an error string. */
export function checkTv(v) {
  if (!v || typeof v !== 'object') return 'nothing to do';
  if ('power' in v) {
    const p = String(v.power).toLowerCase();
    return p === 'on' || p === 'off' ? { power: p } : 'power must be on or off';
  }
  if ('app' in v) {
    const a = ALIASES[name(v.app)] || name(v.app);
    return TV_APPS[a] ? { app: TV_APPS[a] } : `I can open ${Object.keys(TV_APPS).join(', ')}`;
  }
  const key = String(v.key || '').toUpperCase().replace(/[\s-]+/g, '_');
  if (!TV_KEYS.includes(key)) return 'unknown TV button ' + (v.key || '');
  const times = Math.max(1, Math.min(10, Math.round(Number(v.times) || 1)));
  return { key, times };
}
