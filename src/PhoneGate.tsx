import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { navigate, Notice } from './App';
import { Icon } from './ui';

// Phones only: tablets (768px and up) get the table as is.
const PHONE = '(max-width: 700px), (max-height: 500px) and (pointer: coarse)';
const KEY = 'curio:table-anyway';
const subscribe = (cb: () => void) => { const q = matchMedia(PHONE); q.addEventListener('change', cb); return () => q.removeEventListener('change', cb); };

export function PhoneGate({ code, join, children }: { code: string; join: boolean; children: ReactNode }) {
  const phone = useSyncExternalStore(subscribe, () => matchMedia(PHONE).matches);
  const [anyway, setAnyway] = useState(() => sessionStorage.getItem(KEY) === '1');
  if (!phone || anyway) return children;
  return (
    <Notice title="This screen is made for a TV or laptop">
      <p className="mt-8 text-sm text-charcoal">Room code</p>
      <p className="num text-7xl font-semibold leading-none tracking-[0.12em]">{code}</p>
      <p className="serif mt-4 max-w-[34ch] text-lg leading-snug text-charcoal">
        Open <span className="num text-ink">{location.host}</span> on a laptop or TV, choose Join a sale, type the code and pick Show the table.
      </p>
      {join && <button className="btn btn-red mt-6" onClick={() => navigate(`/r/${code}`)}><Icon name="gavel" />Use this phone as a paddle</button>}
      <button className="mt-5 text-sm text-dust underline hover:text-ink" onClick={() => { sessionStorage.setItem(KEY, '1'); setAnyway(true); }}>Proceed anyway</button>
    </Notice>
  );
}
