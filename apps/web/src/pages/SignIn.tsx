import { Navigate, useLocation } from 'react-router';
import { useAuth, type CameFrom } from '../auth';
import { AuthCard } from '../components/AuthCard';
import { SignInForm } from '../components/SignInForm';
import { whereTo } from '../lib/accountWords';

export function SignInPage() {
  const { user } = useAuth();
  const came = (useLocation().state as CameFrom | null) ?? {};

  if (user) return <Navigate to={whereTo(came, user)} replace />;

  return (
    <AuthCard>
      <div className="stack" style={{ gap: 6 }}>
        <h1>Sign in</h1>
        {came.of ? (
          <p className="muted small">You are not signed in any more. Sign in to go on where you were.</p>
        ) : came.from?.startsWith('/projects/') ? (
          <>
            <p className="muted small">This is the address of a script. Sign in to open it.</p>
            <p className="muted small">If you have no account, you need an invitation. Ask the person who sent you this address: in Writers Room they click “Share” and invite you.</p>
          </>
        ) : came.from?.startsWith('/invite/') ? (
          <p className="muted small">Sign in with the account that you have already. Then you can join with it.</p>
        ) : (
          <p className="muted small">Accounts are only made by invitation. If you need one, ask somebody who writes here to invite you.</p>
        )}
      </div>
      <SignInForm forgot />
    </AuthCard>
  );
}
