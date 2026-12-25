// Join by sound (Knock) and by QR. See src/vendor/knock/README.md for the vendored modem.
// The modem loads on first use: most visitors never announce or listen.
const knock = () => import('./vendor/knock');

// Eight tones from 18kHz, above almost everyone's hearing. Firefox resamples the mic to 32kHz and cannot hear it.
const CONFIG = { baseHz: 18000, spacingHz: 125, syncHz: 19125, symbolMs: 30, syncSymbols: 3 };
const VOLUME = 0.2;

// Room codes are four letters from server/rooms.ts ALPHABET; anything else is a mis-decode or a stranger.
export const CODE = /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/;

export async function announceRoom(code: string) {
  const tx = await (await knock()).broadcast(code.toUpperCase(), { ...CONFIG, volume: VOLUME });
  return { stop: () => tx.stop() };
}

export async function listenForRoom(onCode: (code: string) => void) {
  const rx = await (await knock()).listen(bytes => {
    // Anyone with a speaker can transmit and the CRC is not a signature: shape-check first.
    const text = new TextDecoder().decode(bytes).trim().toUpperCase();
    if (CODE.test(text)) onCode(text);
  }, CONFIG);
  return { usable: rx.usable, stop: () => rx.stop() };
}

// A scanned QR is untrusted: accept only this site's own join link or a bare code.
export function parseRoomCode(raw: string, origin = location.origin): string | null {
  const text = raw.trim();
  if (CODE.test(text.toUpperCase())) return text.toUpperCase();
  try {
    const u = new URL(text);
    const m = u.pathname.match(/^\/r\/([A-Za-z]{4})(\/table)?\/?$/);
    return u.origin === origin && m && CODE.test(m[1].toUpperCase()) ? m[1].toUpperCase() : null;
  } catch {
    return null;
  }
}

export const __testing = { CONFIG };
