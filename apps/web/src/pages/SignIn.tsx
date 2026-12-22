import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../auth';
import { SignInForm } from '../components/SignInForm';
import { Wordmark } from '../components/Wordmark';

export function SignInPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  if (user) return <Navigate to={from} replace />;

  return (
    <main className="auth-page">
      <div className="card auth-card stack" style={{ gap: 16 }}>
        <Wordmark to="/sign-in" />
        <div>
          <h1>Sign in</h1>
          <p className="muted small">Writers Room is invite-only. Ask a project Owner for an invitation if you need an account.</p>
        </div>
        <SignInForm onDone={() => navigate(from, { replace: true })}>
          <p className="small" style={{ textAlign: 'center' }}>
            <Link to="/forgot-password">Forgot your password?</Link>
          </p>
        </SignInForm>
      </div>
    </main>
  );
}
