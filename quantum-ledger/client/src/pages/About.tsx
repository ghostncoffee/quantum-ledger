import { Card, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { useInstallUpdate, useUpdate } from '@/hooks/useUpdate';
import { GITHUB_URL, releaseUrl } from '@/lib/utils';
import logoSvg from '@/assets/logo.svg';

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-blue-400 hover:text-blue-300">
      {children}
    </a>
  );
}

export function About() {
  const update = useUpdate();
  const install = useInstallUpdate();
  return (
    <div className="space-y-4 max-w-2xl">
      <h1 className="text-2xl font-bold text-slate-100">About</h1>

      <Card className="space-y-4 text-sm text-slate-400">
        <div className="flex items-center gap-4">
          <img src={logoSvg} alt="" className="h-14 w-14 rounded-xl shrink-0" />
          <div>
            <p className="text-lg font-semibold text-slate-100">Quantum Ledger</p>
            <p>Version {import.meta.env.VITE_APP_VERSION}</p>
            {update?.version && (
              <p className="flex flex-wrap items-center gap-2">
                <ExternalLink href={releaseUrl(update.version)}>Version {update.version} is available</ExternalLink>
                {/* For a version the user skipped. Otherwise the notice above the page has this button. */}
                {update.skipped && update.canInstall && update.state === 'idle' && (
                  <Button size="sm" disabled={install.isPending} onClick={() => install.mutate()}>Update now</Button>
                )}
              </p>
            )}
          </div>
        </div>
        <p>
          A free desktop app for tracking your Star Citizen economy: runs, contracts, mining, trading,
          crew payouts and ships. Your data is stored on this computer, and you choose whether to share
          any of it with your org.
        </p>
        <p className="flex flex-wrap gap-x-5 gap-y-1">
          <ExternalLink href={GITHUB_URL}>Source code</ExternalLink>
          <ExternalLink href={`${GITHUB_URL}/releases`}>Releases</ExternalLink>
          <ExternalLink href={`${GITHUB_URL}/issues`}>Report a problem</ExternalLink>
        </p>
      </Card>

      <Card className="space-y-2 text-sm text-slate-400">
        <CardTitle>License</CardTitle>
        <p>MIT — free to use, modify, and distribute.</p>
        <p>
          The exception is the game telemetry schema, which is covered by
          the Star Citizen Developer Terms and Licence.
        </p>
      </Card>

      <Card className="space-y-2 text-sm text-slate-400">
        <CardTitle>Credits</CardTitle>
        <p>
          Based on{' '}
          <ExternalLink href="https://github.com/Axiomancer/star-citizen-ledger">Star Citizen Ledger</ExternalLink>
          {' '}by Axiomancer.
        </p>
        <p>
          Ship and blueprint data comes from the{' '}
          <ExternalLink href="https://api.star-citizen.wiki">Star Citizen Wiki</ExternalLink>.
        </p>
        <p>
          Sell prices are reported by players and come from{' '}
          <ExternalLink href="https://uexcorp.space">UEX</ExternalLink>.
        </p>
      </Card>

      <p className="text-xs text-slate-500">
        Not affiliated with Cloud Imperium Games or the Star Citizen project.
      </p>
    </div>
  );
}
