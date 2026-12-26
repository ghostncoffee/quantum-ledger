import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { BalancePrompts } from './BalancePrompts';
import { OrgWipePrompt, UnsharedShips } from './OrgWipePrompt';
import { ErrorMessages } from './ErrorMessages';
import { RefineryAlerts } from './RefineryAlerts';
import { RunOfferPrompt } from './RunOfferPrompt';
import { UpdateNotice } from './UpdateNotice';

export function Layout() {
  return (
    <div className="flex h-screen overflow-hidden bg-[#0a0e1a]">
      <Sidebar />
      <main className="flex-1 overflow-y-auto">
        <div className="p-6 max-w-7xl mx-auto">
          <UpdateNotice />
          <OrgWipePrompt />
          <UnsharedShips />
          <RefineryAlerts />
          <RunOfferPrompt />
          <BalancePrompts />
          <Outlet />
        </div>
      </main>
      <ErrorMessages />
    </div>
  );
}
