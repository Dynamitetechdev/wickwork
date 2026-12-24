'use client';
import dynamic from 'next/dynamic';

const Workspace = dynamic(() => import('@/components/Workspace'), { ssr: false, loading: () => <div className="boot">Opening workspace…</div> });
export default function Page() { return <Workspace />; }
