import { useEffect, useRef, useState } from 'react';
import { announceRoom, listenForRoom, parseRoomCode } from './join';

export const Beta = () => <span className="smallcaps border border-current px-1 text-[0.7rem] leading-tight text-vermilion">Beta</span>;

// A press is required anyway: an AudioContext needs a user gesture.
export function KnockAnnounce({ code }: { code: string }) {
  const [on, setOn] = useState(false);
  const [failed, setFailed] = useState(false);
  const tx = useRef<{ stop(): void } | null>(null);
  useEffect(() => () => tx.current?.stop(), []);

  const toggle = async () => {
    if (tx.current) { tx.current.stop(); tx.current = null; setOn(false); return; }
    setFailed(false);
    try { tx.current = await announceRoom(code); setOn(true); } catch { setFailed(true); }
  };

  return (
    <div>
      <button type="button" className={`btn ${on ? 'btn-ink' : ''}`} aria-pressed={on} onClick={() => void toggle()}>
        {on ? 'Announcing by sound' : 'Announce by sound'} <Beta />
      </button>
      <p className="mt-1 text-xs text-dust">
        {failed ? 'This device would not play the signal. Share the code instead.' : 'Silent, above hearing. Dealers tap Listen on the join page.'}
      </p>
    </div>
  );
}

type ListenState = 'idle' | 'starting' | 'listening' | 'unusable' | 'denied' | 'blocked';
const LABEL: Record<ListenState, string> = {
  idle: 'Listen', starting: 'Starting…', listening: 'Listening…',
  unusable: 'Cannot hear it', denied: 'Microphone needed', blocked: 'Audio failed',
};
const HELP: Partial<Record<ListenState, string>> = {
  listening: 'Hold the phone near the host screen while it announces.',
  unusable: 'This browser (Firefox, mostly) resamples the microphone too low to hear the signal. Scan or type the code.',
  denied: 'Allow microphone access, or scan or type the code instead.',
  blocked: 'The browser refused the audio processor. Reload, or scan or type the code.',
};

export function useKnockListen(onCode: (code: string) => void) {
  const [state, setState] = useState<ListenState>('idle');
  const rx = useRef<{ stop(): void } | null>(null);
  const stop = () => { rx.current?.stop(); rx.current = null; };
  useEffect(() => stop, []);

  const toggle = async () => {
    if (rx.current) { stop(); setState('idle'); return; }
    setState('starting');
    try {
      // The host repeats the frame: stop on the first hit so the mic does not stay open.
      const r = await listenForRoom(code => { stop(); setState('idle'); onCode(code); });
      rx.current = r;
      setState(r.usable ? 'listening' : 'unusable');
      if (!r.usable) stop();
    } catch (e) {
      // The mic opens first and the worklet second, so only these two names mean permission.
      const name = e instanceof Error ? e.name : '';
      setState(name === 'NotAllowedError' || name === 'NotFoundError' ? 'denied' : 'blocked');
    }
  };

  return { state, toggle, label: LABEL[state], help: HELP[state] };
}

interface Detector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }
type DetectorCtor = new (o?: { formats?: string[] }) => Detector;

// Built on the browser's BarcodeDetector; always offered, and says so plainly where it is missing.
export function QrScanner({ onScan, onClose }: { onScan: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const scan = useRef(onScan);
  scan.current = onScan;

  useEffect(() => {
    let live = true, frame = 0, stream: MediaStream | null = null;
    const Ctor = (globalThis as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
    if (typeof Ctor !== 'function') { setError('This browser cannot scan QR codes. Type the code instead.'); return; }
    const detector = new Ctor({ formats: ['qr_code'] });
    const tick = async () => {
      if (!live) return;
      const v = video.current;
      if (v && v.readyState === v.HAVE_ENOUGH_DATA) {
        try {
          for (const r of await detector.detect(v)) {
            const code = parseRoomCode(r.rawValue);
            if (code && live) { live = false; scan.current(code); return; }
          }
        } catch { /* a blurred frame; try the next */ }
      }
      frame = requestAnimationFrame(() => void tick());
    };
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (!live || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        void tick();
      } catch (e) {
        if (live) setError(e instanceof DOMException && e.name === 'NotAllowedError' ? 'Camera permission denied. Type the code instead.' : 'Could not open the camera. Type the code instead.');
      }
    })();
    return () => { live = false; cancelAnimationFrame(frame); stream?.getTracks().forEach(t => t.stop()); };
  }, []);

  return (
    <div className="mb-4">
      <div className="hung hung-tight relative mx-auto aspect-square w-full max-w-xs bg-ink">
        <video ref={video} playsInline muted className="h-full w-full object-cover" aria-label="Camera viewfinder" />
        <div className="pointer-events-none absolute inset-8 border-2 border-gallery/70" />
        {error && <p role="alert" className="absolute inset-0 flex items-center justify-center bg-ink/85 px-6 text-center text-sm text-gallery">{error}</p>}
      </div>
      <p className="mt-2 text-center text-xs text-dust">Point at the QR on the host screen</p>
      <button type="button" className="btn btn-ghost mt-1 w-full" onClick={onClose}>Cancel</button>
    </div>
  );
}
