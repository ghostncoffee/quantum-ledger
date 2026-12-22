import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { BalancePrompts } from './BalancePrompts';
import { OrgWipePrompt } from './OrgWipePrompt';
import { ErrorMessages } from './ErrorMessages';

export function Layout() {
  return (
    <div className="flex h-screen overflow-hidden bg-[#0a0e1a]">
      <Sidebar />
      <main className="flex-1 overflow-y-auto">
        <div className="p-6 max-w-7xl mx-auto">
          <OrgWipePrompt />
          <BalancePrompts />
          <Outlet />
        </div>
      </main>
      <ErrorMessages />
    </div>
  );
}
