import { AccountMenu } from './AccountMenu';
import { NotificationBell } from './NotificationBell';
import { Wordmark } from './Wordmark';

export function TopBar({ search, onSearch }: { search?: string; onSearch?: (v: string) => void }) {
  return (
    <header className="topbar">
      <Wordmark />
      {onSearch && (
        <input
          className="input search"
          type="search"
          placeholder="Search projects"
          value={search ?? ''}
          onChange={(e) => onSearch(e.target.value)}
          aria-label="Search projects"
        />
      )}
      <div className="grow" />
      <div className="row topbar-account">
        <NotificationBell />
        <AccountMenu />
      </div>
    </header>
  );
}
