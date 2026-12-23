import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { useLogStatus } from '@/hooks/useLogStatus';
import { settingsApi } from '@/lib/api';
import { NewRunModal } from '@/pages/Runs';

function Step({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-[240px] flex-1">
        <p className="text-sm font-medium text-slate-200">{title}</p>
        <p className="text-sm text-slate-400">{children}</p>
      </div>
      {action}
    </li>
  );
}

const linkClass = 'text-sm text-blue-400 hover:text-blue-300';

/** What a new user can do first. Shown on the dashboard until they log a run or hide it. */
export function GetStarted() {
  const qc = useQueryClient();
  const [newRunOpen, setNewRunOpen] = useState(false);
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: settingsApi.get });
  const log = useLogStatus();
  const hide = useMutation({
    mutationFn: () => settingsApi.update({ getStartedHidden: true }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });

  if (!settings || settings.getStartedHidden === 'true') return null;
  const inOrg = settings.clanSyncEnabled === 'true';
  return (
    <Card>
      <CardHeader className="mb-1">
        <CardTitle>Get started</CardTitle>
        <Button size="sm" variant="ghost" disabled={hide.isPending} onClick={() => hide.mutate()}>Hide</Button>
      </CardHeader>
      <ol className="divide-y divide-[#1e2d4f]">
        <Step
          title="Log your first run"
          action={<Button size="sm" onClick={() => setNewRunOpen(true)}>New Run</Button>}
        >
          Pick what you're going to do, such as mining or hauling, and write down what you earn and spend.
        </Step>
        <Step
          title={log?.path ? 'Your game was found' : "Your game wasn't found yet"}
          action={!log?.path && <Link to="/settings" className={linkClass}>Choose the folder</Link>}
        >
          {log?.path
            ? 'Missions and blueprints are saved by themselves while you play LIVE.'
            : 'Start Star Citizen once. If this stays, tell the app where the game is installed.'}
        </Step>
        <Step
          title={inOrg ? "You're connected to your org" : 'In an org? Connect to it'}
          action={!inOrg && <Link to="/settings#org-sync" className={linkClass}>Show me how</Link>}
        >
          {inOrg
            ? 'Your org sees what you log after an officer has approved you.'
            : 'Only if your org uses Quantum Ledger too. You can skip this.'}
        </Step>
      </ol>
      {newRunOpen && <NewRunModal open onClose={() => setNewRunOpen(false)} />}
    </Card>
  );
}
