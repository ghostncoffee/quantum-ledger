import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useNow } from '@/hooks/useNow';
import { refinerySessionsApi } from '@/lib/api';
import { alertKey, describeJob, isReady, readyAt, type RefineryJob } from '@/lib/refineryJobs';
import { plural } from '@/lib/utils';

const SHOWN = 3;

// Kept in the browser's storage, so that restarting the app doesn't repeat an alert.
const NOTIFIED = 'refinery-alerts-notified';
const DISMISSED = 'refinery-alerts-dismissed';

function load(name: string): string[] {
  try {
    const keys = JSON.parse(localStorage.getItem(name) ?? '[]');
    return Array.isArray(keys) ? keys : [];
  } catch {
    return [];
  }
}

/** Says on every page, and in a desktop notification, that a refinery job is ready. */
export function RefineryAlerts() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const now = useNow();
  const [dismissed, setDismissed] = useState(() => load(DISMISSED));
  const { data: jobs = [] } = useQuery<RefineryJob[]>({
    queryKey: ['refinery-sessions'],
    queryFn: refinerySessionsApi.list,
  });

  const ready = jobs.filter(job => isReady(job, now));
  const readyKeys = ready.map(alertKey).join();
  const hasTimer = jobs.some(job => readyAt(job) !== null);

  // Only browsers ask. The desktop app is always allowed.
  useEffect(() => {
    if (hasTimer && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void Notification.requestPermission();
    }
  }, [hasTimer]);

  useEffect(() => {
    if (ready.length === 0 || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const notified = load(NOTIFIED);
    const fresh = ready.filter(job => !notified.includes(alertKey(job)));
    if (fresh.length === 0) return;
    localStorage.setItem(NOTIFIED, JSON.stringify(ready.map(alertKey)));
    const notification = new Notification(
      fresh.length === 1 ? 'Refining complete' : `${plural(fresh.length, 'refinery job')} ready`,
      { body: fresh.map(describeJob).join('\n') },
    );
    notification.onclick = () => {
      window.focus();
      navigate('/refining');
    };
    // readyKeys stands for `ready`, which is a new array every second.
  }, [readyKeys]);

  const dismiss = () => {
    const keys = ready.map(alertKey);
    localStorage.setItem(DISMISSED, JSON.stringify(keys));
    setDismissed(keys);
  };

  const shown = ready.filter(job => !dismissed.includes(alertKey(job)));
  // The Refining page marks each ready job itself.
  if (shown.length === 0 || pathname === '/refining') return null;
  return (
    <Card role="status" className="mb-4 flex flex-wrap items-center gap-2">
      <Bell size={16} className="shrink-0 text-emerald-400" />
      <div className="min-w-[240px] flex-1 text-sm text-slate-300">
        <p>{shown.length === 1 ? 'A refinery job is ready:' : `${shown.length} refinery jobs are ready:`}</p>
        {shown.slice(0, SHOWN).map(job => <p key={job.id} className="text-slate-100">{describeJob(job)}</p>)}
        {shown.length > SHOWN && <p className="text-xs text-slate-500">{shown.length - SHOWN} more</p>}
      </div>
      <Button size="sm" onClick={() => navigate('/refining')}>Open Refining</Button>
      <Button size="sm" variant="secondary" onClick={dismiss}>Dismiss</Button>
    </Card>
  );
}
