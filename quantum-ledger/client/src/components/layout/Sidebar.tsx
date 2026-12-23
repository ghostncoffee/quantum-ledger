import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NavLink, useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { NewRunModal } from '@/pages/Runs';
import {
  LayoutDashboard, Pickaxe, TrendingUp, Wrench, FileText,
  Package, MapPin, Users, Car, BookOpen, ChevronDown, Gamepad2,
  FlaskConical, Recycle, Zap, List, Plus, Info, Building2,
} from 'lucide-react';
import { settingsApi } from '@/lib/api';
import { cn, GITHUB_URL } from '@/lib/utils';
import { TelemetryIndicator } from './TelemetryIndicator';
import logoSvg from '@/assets/logo.svg';

function GithubIcon({ size = 14, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M12 2C6.477 2 2 6.477 2 12c0 4.418 2.865 8.166 6.839 9.489.5.092.682-.217.682-.482 0-.237-.009-.868-.013-1.703-2.782.604-3.369-1.341-3.369-1.341-.454-1.155-1.11-1.463-1.11-1.463-.908-.62.069-.608.069-.608 1.003.07 1.531 1.03 1.531 1.03.892 1.529 2.341 1.087 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.11-4.555-4.943 0-1.091.39-1.984 1.029-2.683-.103-.253-.446-1.27.098-2.647 0 0 .84-.269 2.75 1.025A9.578 9.578 0 0 1 12 6.836c.85.004 1.705.115 2.504.337 1.909-1.294 2.747-1.025 2.747-1.025.546 1.377.203 2.394.1 2.647.64.699 1.028 1.592 1.028 2.683 0 3.842-2.339 4.687-4.566 4.935.359.309.678.919.678 1.852 0 1.336-.012 2.415-.012 2.743 0 .267.18.578.688.48C19.138 20.163 22 16.418 22 12c0-5.523-4.477-10-10-10z"/>
    </svg>
  );
}

const RUN_PATHS = ['/mining', '/refining', '/salvaging', '/trading', '/crafting', '/contracts', '/runs'];

const RUN_ITEMS = [
  { to: '/mining',    icon: Pickaxe,      label: 'Mining'     },
  { to: '/refining',  icon: FlaskConical, label: 'Refining'   },
  { to: '/salvaging', icon: Recycle,      label: 'Salvaging'  },
  { to: '/trading',   icon: TrendingUp,   label: 'Trading'    },
  { to: '/crafting',  icon: Wrench,       label: 'Crafting'   },
  { to: '/contracts', icon: FileText,     label: 'Contracts'  },
];

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors mb-0.5',
    isActive
      ? 'bg-blue-600/20 text-blue-300 border border-blue-700/40'
      : 'text-slate-400 hover:bg-[#141c35] hover:text-slate-200',
  );

function NavItem({ to, icon: Icon, label, end = false }: { to: string; icon: React.ElementType; label: string; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className={navLinkClass}>
      <Icon size={15} />
      {label}
    </NavLink>
  );
}

function Divider() {
  return <div className="my-2 border-t border-[#1e2d4f]/50" />;
}

export function Sidebar() {
  const location = useLocation();
  const isRunActive = RUN_PATHS.some(p =>
    location.pathname === p || location.pathname.startsWith(p + '/'),
  );
  const [runsOpen, setRunsOpen] = useState(isRunActive);
  const [newRunOpen, setNewRunOpen] = useState(false);
  const { data: settings } = useQuery<any>({ queryKey: ['settings'], queryFn: settingsApi.get });

  useEffect(() => {
    if (isRunActive) setRunsOpen(true);
  }, [isRunActive]);

  return (
    <aside className="flex h-screen w-56 flex-col border-r border-[#1e2d4f] bg-[#0a0e1a]">
      <div className="flex items-center gap-2.5 px-4 py-4 border-b border-[#1e2d4f]">
        <img src={logoSvg} alt="Quantum Ledger" className="h-8 w-8 rounded-lg shrink-0" />
        <div className="min-w-0">
          <span className="font-bold text-slate-100 text-sm leading-tight block">Quantum Ledger</span>
          <span className="text-[10px] text-slate-600 leading-tight block">Star Citizen</span>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto py-3 px-2">
        <Button className="w-full justify-center mb-2" onClick={() => setNewRunOpen(true)}>
          <Plus size={15} /> New Run
        </Button>

        <NavItem to="/" icon={LayoutDashboard} label="Dashboard" end />

        <Divider />

        <NavItem to="/accounting" icon={BookOpen}  label="Accounting" />
        <NavItem to="/inventory"  icon={Package}   label="Inventory"  />
        <NavItem to="/locations"  icon={MapPin}     label="Locations"  />

        <Divider />

        {/* All Runs — opens the list; the chevron folds the group */}
        <div
          className={cn(
            'flex items-center rounded-lg text-sm font-medium transition-colors mb-0.5',
            isRunActive
              ? 'bg-blue-600/20 text-blue-300 border border-blue-700/40'
              : 'text-slate-400 hover:bg-[#141c35] hover:text-slate-200',
          )}
        >
          <NavLink to="/runs" className="flex flex-1 items-center gap-2.5 py-2 pl-3">
            <List size={15} />
            All Runs
          </NavLink>
          <button
            type="button"
            aria-label="Show run types"
            aria-expanded={runsOpen}
            onClick={() => setRunsOpen(o => !o)}
            className="self-stretch px-3"
          >
            <ChevronDown
              size={13}
              className={cn('transition-transform duration-200', runsOpen && 'rotate-180')}
            />
          </button>
        </div>

        {runsOpen && (
          <div className="ml-3 pl-2 border-l border-[#1e2d4f]/70 mb-0.5">
            {RUN_ITEMS.map(item => (
              <NavItem key={item.to} to={item.to} icon={item.icon} label={item.label} />
            ))}
          </div>
        )}

        <NavItem to="/blueprints" icon={Zap}      label="Blueprints" />

        <Divider />

        <NavItem to="/crew"     icon={Users} label="Crew"     />
        <NavItem to="/vehicles" icon={Car}   label="Vehicles" />
        {settings?.clanSyncEnabled === 'true' && <NavItem to="/org" icon={Building2} label="Org" />}

        <Divider />

        <NavItem to="/settings" icon={Gamepad2} label="Settings" />
        <NavItem to="/about"    icon={Info}     label="About"    />
      </nav>

      <TelemetryIndicator />

      <div className="px-4 py-3 border-t border-[#1e2d4f] flex items-center justify-between">
        <p className="text-xs text-slate-600">v{import.meta.env.VITE_APP_VERSION} · local only</p>
        <a
          href={GITHUB_URL}
          target="_blank"
          rel="noreferrer"
          title="View on GitHub"
          className="text-slate-600 hover:text-slate-300 transition-colors"
        >
          <GithubIcon size={14} />
        </a>
      </div>

      {newRunOpen && <NewRunModal open onClose={() => setNewRunOpen(false)} />}
    </aside>
  );
}
