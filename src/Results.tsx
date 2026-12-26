import { motion } from 'motion/react';
import { ARTISTS, places, type Purchase } from '../shared/engine';
import { navigate } from './App';
import { ARTIST_META, Painting } from './art';
import { act, send } from './net';
import type { Ctx } from './Saleroom';
import { Icon, Money, money, MUSEUMS, Paddle, ROMAN, Wordmark } from './ui';

const ease = [0.16, 1, 0.3, 1] as const;
const stagger = { hidden: {}, show: { transition: { staggerChildren: 0.35, delayChildren: 0.3 } } };
const item = { hidden: { opacity: 0, y: 24 }, show: { opacity: 1, y: 0, transition: { duration: 0.7, ease } } };

function Shell({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <motion.div role="dialog" aria-modal aria-label={label} className="fixed inset-0 z-50 overflow-hidden bg-ivory"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.4 }}>
      <div className="mx-auto flex h-full max-w-[1100px] flex-col px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-8 sm:pt-6 lg:[@media(min-height:900px)]:pt-10">{children}</div>
    </motion.div>
  );
}

export function RoundResults({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const { g, s, names } = ctx;
  const r = g.results[g.results.length - 1];
  const before = r.cashAfter.map((c, i) => c - r.payouts[i]);
  const prevValue = (a: number) => g.markers[a].slice(0, r.round - 1).reduce((x, y) => x + y, 0);
  const fallen = ARTISTS.map((_, a) => a).filter(a => !r.ranking.includes(a) && prevValue(a) > 0);
  const surge = r.ranking.filter(a => prevValue(a) > 0);
  const isHost = s.room.host === s.me;
  return (
    <Shell label={`Round ${ROMAN[r.round]} results`}>
      <div className="flex items-center justify-between border-b border-ink pb-2">
        <Wordmark className="text-2xl" />
        <button className="btn btn-ghost min-h-10" onClick={onClose}>See the table</button>
      </div>
      <h1 className="display mt-3 text-[clamp(2rem,min(7vw,8vh),5.5rem)] sm:mt-5">Round {ROMAN[r.round]}, settled.</h1>
      <p className="serif mt-1 max-w-[56ch] text-charcoal sm:text-lg">
        {r.endedBy !== null ? `A fifth ${ARTISTS[r.endedBy]} closed the round.` : 'The last painting in play closed the round.'} The bank buys back every painting at the new prices.
      </p>

      <motion.ol variants={stagger} initial="hidden" animate="show" className="mt-4 grid grid-cols-3 gap-2 sm:mt-6 sm:gap-4">
        {r.ranking.map((a, i) => (
          <motion.li key={a} variants={item} className="min-w-0 border border-ink bg-gallery p-2 sm:p-4">
            <p className="num text-xs text-dust sm:text-sm">{['1st', '2nd', '3rd'][i]} · {r.counts[a]}<span className="hidden sm:inline"> on the table</span></p>
            <p className="serif mt-0.5 flex min-w-0 items-center gap-1.5 text-base sm:text-2xl lg:text-3xl"><span className="h-2.5 w-2.5 shrink-0 sm:h-3 sm:w-3" style={{ background: ARTIST_META[a].color }} /><span className="truncate">{ARTISTS[a]}</span></p>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3 sm:mt-3">
              <Money value={r.values[a]} className="text-lg font-semibold sm:text-3xl lg:text-4xl" />
              <span className="num text-xs text-forest sm:text-sm">+{money(r.markers[a])}</span>
            </div>
            <p className="hidden text-xs text-dust sm:block">per painting{prevValue(a) ? `, up from ${money(prevValue(a))}` : ''}</p>
          </motion.li>
        ))}
      </motion.ol>

      {(surge.length > 0 || fallen.length > 0) && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.6 }} className="mt-3 flex flex-wrap gap-x-8 gap-y-1 text-xs sm:text-sm">
          {surge.map(a => <p key={a}><b>{ARTISTS[a]}</b> compounds: holders are rewarded.</p>)}
          {fallen.map(a => <p key={a} className="text-vermilion-deep"><b>{ARTISTS[a]}</b> falls out of fashion: worthless this round.</p>)}
        </motion.div>
      )}

      <motion.section initial="hidden" animate="show" variants={{ hidden: {}, show: { transition: { staggerChildren: 0.2, delayChildren: 1.5 } } }} className="mt-4 min-h-0 flex-1 sm:mt-6">
        <h2 className="display border-b border-ink pb-1 text-2xl sm:text-3xl">The bank pays out</h2>
        <ul className="divide-y hair">
          {g.players.map((p, i) => (
            <motion.li key={p.id} variants={item} className="grid grid-cols-[auto_1fr_auto] items-center gap-3 py-2 sm:gap-4 sm:py-3">
              <Paddle museum={ctx.museumOf(i)} size={22} />
              <div className="min-w-0">
                <p className="truncate font-semibold">{names[i]}</p>
                <p className="text-xs text-dust">{money(before[i])} before</p>
              </div>
              <div className="flex items-baseline gap-3 text-right">
                <p className={`num text-xs sm:text-sm ${r.payouts[i] ? 'text-forest' : 'text-dust'}`}>{r.payouts[i] ? `+${money(r.payouts[i])}` : 'nothing sold'}</p>
                <Money value={r.cashAfter[i]} className="text-lg font-semibold sm:text-2xl" />
              </div>
            </motion.li>
          ))}
        </ul>
      </motion.section>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-ink pt-3">
        {isHost
          ? <button className="btn btn-red" onClick={() => act({ t: 'next' })}><Icon name="gavel" />Open round {ROMAN[r.round + 1]}</button>
          : <p className="text-sm text-charcoal sm:text-base">The host opens round {ROMAN[r.round + 1]}. It opens by itself shortly.</p>}
        <p className="text-xs text-dust sm:text-sm">New paintings are dealt before rounds II and III. None before IV.</p>
      </div>
    </Shell>
  );
}

const profit = (l: Purchase) => (l.soldFor ?? 0) - l.paid;

export function FinalResults({ ctx }: { ctx: Ctx }) {
  const { g, names, s } = ctx;
  const order = g.players.map((_, i) => i).sort((a, b) => g.players[b].cash - g.players[a].cash);
  const winner = order[0];
  const place = places(g.players.map(p => p.cash));
  const winners = order.filter(i => place[i] === 1);
  const values = g.markers.map(m => m.reduce((x, y) => x + y, 0));
  const topArtist = values.indexOf(Math.max(...values));
  const paid = g.ledger.filter(l => l.paid > 0 || (l.soldFor ?? 0) > 0);
  const best = paid.slice().sort((a, b) => profit(b) - profit(a))[0];
  const worst = paid.slice().sort((a, b) => profit(a) - profit(b))[0];
  const hall = (label: string, l?: Purchase) => l && (
    <div className="flex min-w-0 gap-3 border-t border-ink pt-2 sm:gap-4 sm:pt-3">
      <div className="hidden w-20 shrink-0 gap-1 sm:flex">{l.cards.map(c => <div key={c.id} className="hung hung-tight flex-1"><Painting id={s.room.art[c.id]} /></div>)}</div>
      <div className="min-w-0">
        <p className="text-xs text-dust sm:text-sm">{label}</p>
        <p className="truncate text-sm font-semibold sm:text-base">{names[l.seat]}, round {ROMAN[l.round]}</p>
        <p className="num text-xs sm:text-sm">{money(l.paid)} → {money(l.soldFor ?? 0)} <span className={profit(l) < 0 ? 'text-vermilion-deep' : 'text-forest'}>({profit(l) < 0 ? '−' : '+'}{money(Math.abs(profit(l)))})</span></p>
      </div>
    </div>
  );

  return (
    <Shell label="Final results">
      <div className="flex items-center justify-between gap-2 border-b border-ink pb-2">
        <Wordmark className="text-2xl" />
        <div className="flex justify-end gap-2">
          {s.room.host === s.me && <button className="btn btn-red px-3 sm:px-[1.15rem]" onClick={() => void send('rematch')}>Another sale</button>}
          <button className="btn px-3 sm:px-[1.15rem]" onClick={() => navigate('/')}><span className="sm:hidden">Leave</span><span className="hidden sm:inline">Leave the auction house</span></button>
        </div>
      </div>
      <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 1, ease }} className="flex min-h-0 flex-1 flex-col items-center justify-center py-2 text-center">
        <p className="serif italic text-charcoal sm:text-lg">After four rounds, {winners.length > 1 ? 'the richest museums share the win' : 'the richest museum is'}</p>
        <div className="mt-2 flex justify-center gap-3 sm:mt-4">{winners.map(i => <Paddle key={i} museum={ctx.museumOf(i)} size={44} raised />)}</div>
        <h1 className="display mt-1 text-[clamp(2.4rem,min(9vw,10vh),6.5rem)] leading-none text-balance">{winners.map(i => names[i]).join(' & ')}</h1>
        <p className="serif mt-1 italic sm:text-xl">{winners.map(i => MUSEUMS[ctx.museumOf(i)].name).join(' & ')}</p>
        <Money value={g.players[winner].cash} className="mt-1 block text-3xl font-semibold sm:mt-2 sm:text-4xl" />
      </motion.div>

      <motion.ol variants={stagger} initial="hidden" animate="show" className="shrink-0 divide-y hair border-y border-ink">
        {order.map(i => (
          <motion.li key={i} variants={item} className="grid grid-cols-[1.5rem_auto_1fr_auto] items-center gap-3 py-2 sm:grid-cols-[2.5rem_auto_1fr_auto] sm:gap-4 sm:py-2.5">
            <span className="num text-dust sm:text-lg">{place[i]}</span>
            <Paddle museum={ctx.museumOf(i)} size={22} />
            <div className="min-w-0">
              <p className="truncate font-semibold">{names[i]}</p>
              <div className="mt-1 hidden gap-1 overflow-hidden sm:flex">
                {g.ledger.filter(l => l.seat === i).flatMap(l => l.cards).slice(0, 14).map(c => (
                  <div key={c.id} className="h-8 w-6 shrink-0 border border-ink/50 bg-gallery p-[2px]"><Painting id={s.room.art[c.id]} fit="cover" className="h-full w-full" /></div>
                ))}
              </div>
            </div>
            <Money value={g.players[i].cash} className="text-lg font-semibold sm:text-xl" />
          </motion.li>
        ))}
      </motion.ol>

      <section className="mt-3 grid shrink-0 grid-cols-1 gap-2 sm:mt-5 sm:gap-6 md:grid-cols-3">
        <div className="border-t border-ink pt-2 sm:pt-3">
          <p className="text-xs text-dust sm:text-sm">Most valuable artist</p>
          <p className="serif flex items-center gap-2 text-lg sm:text-2xl"><span className="h-3 w-3" style={{ background: ARTIST_META[topArtist].color }} />{ARTISTS[topArtist]}</p>
          <p className="num text-xs sm:text-sm">{money(values[topArtist])} banked across the game</p>
        </div>
        {hall('Best purchase', best)}
        {hall('Most disastrous investment', worst !== best ? worst : undefined)}
      </section>
      <p className="serif mt-4 hidden text-center italic text-charcoal lg:[@media(min-height:860px)]:block">The saleroom is closed. Good taste remains optional.</p>
    </Shell>
  );
}
