'use client';
import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useState } from 'react';
import { useSession, useSettings } from '@/lib/store';
import { deleteLink, joinLink, linkUrl, readLink, startLink, syncNow } from '@/lib/sync';
import { Shell } from './Dialogs';

function Code({ text }: { text: string }) {
  const { n, path } = useMemo(() => {
    const q = qrcode(0, 'M'); q.addData(text); q.make();
    const n = q.getModuleCount();
    let path = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
    return { n, path };
  }, [text]);
  // Always dark on white, with a clear border, or some phone cameras cannot read it.
  return <svg className="qr" viewBox={`-4 -4 ${n + 8} ${n + 8}`} role="img" aria-label="Code to scan with your phone" shapeRendering="crispEdges"><rect x="-4" y="-4" width={n + 8} height={n + 8} fill="#fff" /><path d={path} fill="#000" /></svg>;
}

export default function SyncDialog() {
  const link = useSettings((s) => s.link), { synced, syncError, joining, set } = useSession(), [ready, setReady] = useState<boolean | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [code, setCode] = useState(''), [copied, setCopied] = useState(false), [sure, setSure] = useState(false);
  useEffect(() => { fetch('/api/sync').then((r) => r.json()).then((r) => setReady(!!r.ready)).catch(() => setReady(true)); if (useSettings.getState().link) void syncNow(); return () => useSession.getState().set({ joining: null }); }, []);
  const go = async (f: () => Promise<void>) => { setBusy(true); setError(''); try { await f(); set({ joining: null }); setCode(''); setSure(false); } catch (e) { setError(e instanceof Error && !(e instanceof TypeError) ? e.message : 'No connection'); } setBusy(false); };
  const local = /^(localhost|127\.|\[::1\])/.test(location.host), typed = readLink(code), problem = error && <p className="rule" role="alert"><b>{error}.</b></p>;

  if (ready === false) return <Shell title="Sync my devices"><p>This site has nowhere to keep a shared copy yet. The README says how to add one.</p></Shell>;
  if (joining && joining !== link?.key) return <Shell title="Link this device?">
    <p>This device will show the same drawings, alerts, watchlists, templates and indicators as the one the link came from. Drawings already here are kept and added to it.</p>
    <p className="rule">Only continue if the link is your own.{link && ' This device will leave the one it is linked to now.'}</p>{problem}
    <div className="two"><button className="btn" disabled={busy} onClick={() => set({ dialog: null })}>Cancel</button><button className="btn primary" disabled={busy} onClick={() => go(() => joinLink(joining))}>{busy ? 'Linking…' : 'Link this device'}</button></div></Shell>;
  if (link) return <Shell title="Sync my devices">
    <p><b>Sync is on.</b> {syncError || (synced ? `Up to date at ${new Date(synced).toLocaleTimeString()}.` : 'Connecting…')}</p>
    {local ? <p className="rule">Your phone cannot open this local address. Open Wickwork’s live site on this computer to get a code for it.</p> : <><p>Scan this with your other device’s camera, then press Link this device.</p><Code text={linkUrl(link.key)} /></>}
    <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(linkUrl(link.key)); setCopied(true); } catch { setError('Copying was blocked by the browser'); } }}>{copied ? 'Copied' : 'Copy link instead'}</button>
    <p className="rule">Treat the code like a password. Anyone who has it can see and change your drawings.</p>{problem}
    <div className="two"><button className="btn" disabled={busy} onClick={() => useSettings.getState().set({ link: null })}>Stop on this device</button>
      <button className="btn" disabled={busy} onClick={() => (sure ? go(deleteLink) : setSure(true))}>{sure ? 'Yes, stop everywhere' : 'Stop everywhere'}</button></div>
    <p className="rule">Stopping never deletes drawings from a device. Stopping everywhere deletes the online copy, and the code stops working.</p></Shell>;
  return <Shell title="Sync my devices">
    <p>See the same drawings, alerts, watchlists, templates and indicators on your computer and phone. No account needed, and nobody can see them without your private code.</p>
    <button className="btn primary" disabled={busy || !ready} onClick={() => go(startLink)}>{busy ? 'Turning on…' : 'Turn on sync'}</button>{problem}
    <h3>Already on for another device?</h3>
    <form className="text-form" onSubmit={(e) => { e.preventDefault(); if (typed) go(() => joinLink(typed)); }}><input aria-label="Link from your other device" placeholder="Paste its link" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} /><button className="btn" disabled={!typed || busy}>Link</button></form>
    <p className="rule">Or scan the code it shows with this device’s camera.</p></Shell>;
}
