import { Link, useLocation } from 'react-router';
import { useAuth } from '../auth';
import { Avatar } from './Avatar';
import { Menu } from './Menu';

/** Who is signed in, and what they can do with their account. */
export function AccountMenu() {
  const { user, signOut } = useAuth();
  const { pathname } = useLocation();
  if (!user) return null;
  return (
    <Menu
      label="Account menu"
      trigger={
        <>
          <Avatar user={user} />
          <span className="account-name small truncate">{user.name}</span>
          <span aria-hidden="true">▾</span>
        </>
      }
    >
      {(close) => {
        const links = [
          { to: '/', text: 'All projects' },
          { to: '/account', text: 'Account' },
          ...(user.standing === 'admin' ? [{ to: '/people', text: 'People' }] : []),
        ];
        return (
          <>
            <div className="menu-head">
              <b className="truncate">{user.name}</b>
              <span className="small muted">{user.email}</span>
            </div>
            {links
              .filter(({ to }) => to !== pathname)
              .map(({ to, text }) => (
                <Link role="menuitem" to={to} key={to} onClick={close}>
                  {text}
                </Link>
              ))}
            <button
              role="menuitem"
              onClick={() => {
                close();
                // The page leads to the sign-in page by itself.
                void signOut();
              }}
            >
              Sign out
            </button>
          </>
        );
      }}
    </Menu>
  );
}
