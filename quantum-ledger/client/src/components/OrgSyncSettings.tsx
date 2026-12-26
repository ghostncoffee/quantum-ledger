import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { LeaveOrgModal } from '@/components/LeaveOrgModal';
import { OrgVersionNotice } from '@/components/OrgVersionNotice';
import { SettingsSection } from '@/components/SettingsSection';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Notice';
import { useOrgSharing } from '@/hooks/useOrgSharing';
import { settingsApi } from '@/lib/api';
import { readOrgDetails } from '@/lib/orgDetails';

/** Whether what is sent to this address can be read on the way. This computer itself is fine. */
function isUnencrypted(address: string): boolean {
  const url = address.trim();
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

/** What the org turned off on its server, such as "blueprints or ships". */
function notCollected(sharing: ReturnType<typeof useOrgSharing>): string {
  if (!sharing) return '';
  return [!sharing.activity && 'runs and earnings', !sharing.blueprints && 'blueprints', !sharing.ships && 'ships']
    .filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' or $1');
}

/** The saved settings keep their original "clan" names, so existing setups carry on working. */
export function OrgSyncSettings({ settings }: { settings: any }) {
  const qc = useQueryClient();
  const savedEnabled = settings?.clanSyncEnabled === 'true';
  const savedHandle: string = settings?.clanHandle ?? '';
  const savedUrl: string = settings?.clanServerUrl ?? '';
  const savedAnonymous = settings?.clanAnonymousFleet === 'true';
  const hasToken = settings?.clanAuthTokenSet === 'true';

  const off = notCollected(useOrgSharing());

  const [enabled, setEnabled] = useState(false);
  const [handle, setHandle] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [authToken, setAuthToken] = useState('');
  const [askedAbout, setAskedAbout] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    setEnabled(savedEnabled);
    setHandle(savedHandle);
    setServerUrl(savedUrl);
    setAnonymous(savedAnonymous);
  }, [savedEnabled, savedHandle, savedUrl, savedAnonymous]);

  // Someone who comes here from "Get started" wants to connect, so show them how right away.
  const { hash } = useLocation();
  useEffect(() => { if (hash === '#org-sync') setEnabled(true); }, [hash]);

  const save = useMutation({
    meta: { showsOwnError: true },
    mutationFn: ({ allowUnencrypted }: { allowUnencrypted: boolean }) => settingsApi.update({
      clanSyncEnabled: enabled,
      clanHandle: handle,
      clanServerUrl: serverUrl,
      clanAuthToken: authToken,
      clanAllowUnencrypted: allowUnencrypted,
      clanAnonymousFleet: anonymous,
    }),
    onSuccess: (result: any) => {
      // The server trims what was typed, so show what it kept.
      setHandle(result.clanHandle);
      setServerUrl(result.clanServerUrl);
      setAuthToken('');
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['crew'] });
      qc.invalidateQueries({ queryKey: ['org-version'] });
      qc.invalidateQueries({ queryKey: ['org-sharing'] });
      qc.removeQueries({ queryKey: ['org'] }); // it may be another org now, or another token
    },
  });

  /** The bot and the dashboard give all details in one piece. Pasting that in any field fills in the form. */
  const pasteDetails = (e: React.ClipboardEvent) => {
    const details = readOrgDetails(e.clipboardData.getData('text'));
    if (!details) return;
    e.preventDefault();
    if (details.handle) setHandle(details.handle);
    if (details.serverUrl) setServerUrl(details.serverUrl);
    setAuthToken(details.authToken);
  };

  const connect = (allowUnencrypted: boolean) => {
    setAskedAbout(serverUrl);
    save.mutate({ allowUnencrypted });
  };
  const problem = (save.error as any)?.response?.data;
  // Until the address is changed, the answer is still about this one.
  const refusedUnencrypted = problem?.unencrypted === true && enabled && serverUrl === askedAbout;

  return (
    <SettingsSection
      id="org-sync"
      title="Org sync"
      isOn={savedEnabled}
      description="Only for orgs that run their own Quantum Org Server. It shows your org what you earn, own and unlock. If you play on your own, leave this off."
      toggle={{ label: 'Share with my org', checked: enabled, onChange: setEnabled }}
      onSave={() => connect(false)}
      saving={save.isPending}
      saveLabel={enabled && !savedEnabled ? 'Connect' : undefined}
      savingLabel={enabled ? 'Checking connection…' : undefined}
      changed={enabled !== savedEnabled || handle !== savedHandle || serverUrl !== savedUrl || authToken !== '' || anonymous !== savedAnonymous}
      saved={save.isSuccess}
      status={save.isSuccess && save.data.clanSyncEnabled && (
        <>Connected to {save.data.orgName}. If you're new there, an officer has to approve you before your org sees anything.</>
      )}
      error={save.error && (problem?.unencrypted ? null : problem?.error ?? 'Failed to save org sync settings.')}
      footer={(leaving || (hasToken && savedUrl)) && ( // stays while the dialog shows its result
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Button type="button" variant="danger" onClick={() => setLeaving(true)}><LogOut size={15} /> Leave org…</Button>
          <span className="text-slate-400">Deletes what your org's server stores about you, and disconnects the app.</span>
          {leaving && <LeaveOrgModal onClose={() => setLeaving(false)} onLeft={() => save.reset()} />}
        </div>
      )}
    >
      {savedEnabled && <OrgVersionNotice />}
      {savedEnabled && off && <Notice kind="info">Your org doesn't collect {off}, so the app doesn't send that.</Notice>}
      {!savedEnabled && (
        <div className="rounded-lg border border-[#1e2d4f] bg-[#0f1629] p-3 text-sm text-slate-300">
          <p className="font-medium text-slate-200">Your org gives you what goes in here</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>In your org's Discord, type <code>/link</code> with your in-game name, and wait until an officer approves it.</li>
            <li>Type <code>/token</code> there. Only you see the answer.</li>
            <li>Copy the lines it gives you, and paste them into any box below. That fills in all three.</li>
            <li>Click <strong>Connect</strong>.</li>
          </ol>
          <p className="mt-2 text-slate-400">
            No such commands in your Discord? Ask an officer to send you the Server URL and an Auth token for Quantum Ledger.
          </p>
        </div>
      )}
      <Field label="Server URL" hint="The address of your org's server. Copy it exactly as you got it.">
        <input
          type="text"
          value={serverUrl}
          onChange={e => setServerUrl(e.target.value)}
          onPaste={pasteDetails}
          placeholder="https://org.example.com"
          spellCheck={false}
        />
      </Field>
      <Field label="Auth token" hint="A long code that works like a password for your org's server. Don't share it.">
        <input
          type="password"
          value={authToken}
          onChange={e => setAuthToken(e.target.value)}
          onPaste={pasteDetails}
          placeholder={hasToken ? 'Saved. Leave blank to keep it' : 'Paste it here'}
          autoComplete="off"
        />
      </Field>
      <Field label="Your handle" hint="Your name in Star Citizen. Your org sees you under this name.">
        <input type="text" value={handle} onChange={e => setHandle(e.target.value)} onPaste={pasteDetails} placeholder="Your in-game name" />
      </Field>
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
      <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-200">
        <input
          type="checkbox"
          checked={anonymous}
          onChange={e => setAnonymous(e.target.checked)}
          className="mt-1 h-3.5 w-3.5 shrink-0 cursor-pointer"
        />
        <span>
          Hide who owns which ship, for the whole org
          <span className="block text-xs text-slate-500">
            Your ships are sent under a random code instead of your handle. While you or anyone else has this on, the
            org server hides the owner of every ship. It still shows how many of each ship the org has. Whoever runs
            the server could still work out who sent what.
          </span>
        </span>
      </label>
      <div className="space-y-2 text-xs text-slate-500">
        <p>
          <strong className="text-slate-400">What is shared:</strong> your handle, blueprints and ships, and
          your completed mining, salvage, refining, hauling and contract sessions with their materials, costs
          and payouts, unless you turn off <strong>Share with org</strong> on a run or your org doesn't collect them. That includes run names, labels, client names, and the places and notes you type on hauls. Your
          balance and your check-in and refinery locations are never sent. The app also tells the server which version it is.
        </p>
        <p>
          <strong className="text-slate-400">Who sees it:</strong> anyone with access to your org's server, and members on the <strong>Org</strong> page of their app. If
          your org uses the Discord bot, your handle, totals, rankings, blueprints and ships can also appear in Discord.
        </p>
        <p>
          <strong className="text-slate-400">How long it is kept:</strong> sessions for 90 days unless your org
          changes that, and the activity feed for 30 days. Your all-time totals, blueprints and ships stay on the server.
          Turning this off stops new uploads but doesn't remove what was already sent. To have it deleted, leave the org
          with the button below, or ask your org's officers. Ships sent under a random code are removed when you turn this
          off, or a month after the app last reached the server. Messages already posted in Discord stay there.
        </p>
      </div>
    </SettingsSection>
  );
}
