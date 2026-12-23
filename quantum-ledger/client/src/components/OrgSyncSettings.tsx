import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SettingsSection } from '@/components/SettingsSection';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { settingsApi } from '@/lib/api';

/** Whether what is sent to this address can be read on the way. This computer itself is fine. */
function isUnencrypted(address: string): boolean {
  const url = address.trim();
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

/** The saved settings keep their original "clan" names, so existing setups carry on working. */
export function OrgSyncSettings({ settings }: { settings: any }) {
  const qc = useQueryClient();
  const savedEnabled = settings?.clanSyncEnabled === 'true';
  const savedHandle: string = settings?.clanHandle ?? '';
  const savedUrl: string = settings?.clanServerUrl ?? '';
  const savedServerId: string = settings?.clanServerId ?? '';
  const hasToken = settings?.clanAuthTokenSet === 'true';

  const [enabled, setEnabled] = useState(false);
  const [handle, setHandle] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [serverId, setServerId] = useState('');
  const [authToken, setAuthToken] = useState('');
  const [askedAbout, setAskedAbout] = useState('');

  useEffect(() => {
    setEnabled(savedEnabled);
    setHandle(savedHandle);
    setServerUrl(savedUrl);
    setServerId(savedServerId);
  }, [savedEnabled, savedHandle, savedUrl, savedServerId]);

  const save = useMutation({
    meta: { showsOwnError: true },
    mutationFn: ({ allowUnencrypted }: { allowUnencrypted: boolean }) => settingsApi.update({
      clanSyncEnabled: enabled,
      clanHandle: handle,
      clanServerUrl: serverUrl,
      clanServerId: serverId,
      clanAuthToken: authToken,
      clanAllowUnencrypted: allowUnencrypted,
    }),
    onSuccess: (result: any) => {
      // The server trims what was typed, so show what it kept.
      setHandle(result.clanHandle);
      setServerUrl(result.clanServerUrl);
      setServerId(result.clanServerId);
      setAuthToken('');
      qc.invalidateQueries({ queryKey: ['settings'] });
    },
  });

  const connect = (allowUnencrypted: boolean) => {
    setAskedAbout(serverUrl);
    save.mutate({ allowUnencrypted });
  };
  const problem = (save.error as any)?.response?.data;
  // Until the address is changed, the answer is still about this one.
  const refusedUnencrypted = problem?.unencrypted === true && enabled && serverUrl === askedAbout;

  return (
    <SettingsSection
      title="Org sync"
      description="Share completed sessions, blueprints and your ships with your org's Quantum Org Server. Your org leader can give you the server details."
      toggle={{ label: 'Share with my org', checked: enabled, onChange: setEnabled }}
      onSave={() => connect(false)}
      saving={save.isPending}
      savingLabel={enabled ? 'Checking connection…' : undefined}
      changed={enabled !== savedEnabled || handle !== savedHandle || serverUrl !== savedUrl || serverId !== savedServerId || authToken !== ''}
      saved={save.isSuccess}
      error={save.error && (problem?.unencrypted ? null : problem?.error ?? 'Failed to save org sync settings.')}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Your handle">
          <input type="text" value={handle} onChange={e => setHandle(e.target.value)} placeholder="In-game handle shown to your org" />
        </Field>
        <Field label="Server URL">
          <input type="text" value={serverUrl} onChange={e => setServerUrl(e.target.value)} placeholder="https://org.example.com" />
        </Field>
        <Field label="Server ID">
          <input type="text" value={serverId} onChange={e => setServerId(e.target.value)} placeholder="Shown on the server's dashboard" />
        </Field>
        <Field label="Auth token">
          <input
            type="password"
            value={authToken}
            onChange={e => setAuthToken(e.target.value)}
            placeholder={hasToken ? 'Saved. Leave blank to keep it' : 'From your org leader'}
            autoComplete="off"
          />
        </Field>
      </div>
      {refusedUnencrypted ? (
        <Notice kind="error">
          <p>
            <strong>Not connected. Nothing was sent yet.</strong> This server is on the internet and its address starts
            with http://, so anyone between you and the server can read your auth token. With it, they can see your
            org's data and upload as a member. Ask your org leader for the https:// address. A server without a domain
            name can have one too, from version 2.1.
          </p>
          <Button type="button" variant="danger" className="mt-3" disabled={save.isPending} onClick={() => connect(true)}>
            Send my token unencrypted
          </Button>
        </Notice>
      ) : isUnencrypted(serverUrl) && (
        <Notice kind="warning">
          This address starts with http://, so your auth token and what you share are sent unencrypted. Others on the
          way to the server, or on the same network, could read them. Ask your org leader whether there is an https://
          address.
        </Notice>
      )}
      <div className="space-y-2 text-xs text-slate-500">
        <p>
          <strong className="text-slate-400">What is shared:</strong> your handle, blueprints and ships, and
          your completed mining, salvage, refining, hauling and contract sessions with their materials, costs
          and payouts. That includes run names, labels, client names, and the places and notes you type on hauls. Your
          balance and your check-in and refinery locations are never sent.
        </p>
        <p>
          <strong className="text-slate-400">Who sees it:</strong> anyone with access to your org's server. If
          your org uses the Discord bot, your handle, totals, rankings, blueprints and ships can also appear in Discord.
        </p>
        <p>
          <strong className="text-slate-400">How long it is kept:</strong> sessions for 90 days unless your org
          changes that, and the activity feed for 30 days. Your all-time totals, blueprints and ships stay on the server.
          Turning this off stops new uploads but doesn't remove what was already sent. To have it deleted, ask your org's
          officers. Messages already posted in Discord stay there.
        </p>
      </div>
    </SettingsSection>
  );
}
