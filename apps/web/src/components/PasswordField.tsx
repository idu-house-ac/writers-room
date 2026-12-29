import { useId, useLayoutEffect, useRef, useState } from 'react';
import { MIN_PASSWORD_LENGTH, passwordProblem } from '@writers-room/shared';

/**
 * A field for a password, which can be shown. With `newFor` it is for choosing one, for that person: then the form cannot
 * be sent before the password is good enough, and what is wrong stands under the field.
 */
export function PasswordField(props: { label: string; value: string; onChange: (value: string) => void; newFor?: { email: string; name?: string }; autoFocus?: boolean }) {
  const { label, value, onChange, newFor, autoFocus } = props;
  const [shown, setShown] = useState(false);
  /** Nobody is corrected while they are still typing for the first time. */
  const [checked, setChecked] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const problem = newFor ? passwordProblem(value, newFor) : null;
  useLayoutEffect(() => input.current?.setCustomValidity(problem ?? ''), [problem]);
  const told = checked ? problem : null;

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="password-field">
        <input
          id={id}
          ref={input}
          className="input"
          type={shown ? 'text' : 'password'}
          autoComplete={newFor ? 'new-password' : 'current-password'}
          autoCapitalize="none"
          spellCheck={false}
          required
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => setChecked((was) => was || value !== '')}
          onInvalid={(e) => {
            if (!newFor) return;
            // Said under the field, not in a bubble of the browser.
            e.preventDefault();
            setChecked(true);
            if (e.currentTarget.form?.querySelector('input:invalid') === e.currentTarget) e.currentTarget.focus();
          }}
          aria-invalid={told ? true : undefined}
          aria-describedby={newFor ? `${id}-hint` : undefined}
        />
        {/* The name must not have "password" in it: programs that fill in passwords would take it for a field. */}
        <button type="button" className="btn btn-ghost btn-sm" aria-label="Show what you type" aria-pressed={shown} onMouseDown={(e) => e.preventDefault()} onClick={() => setShown((s) => !s)}>
          {shown ? 'Hide' : 'Show'}
        </button>
      </div>
      {newFor && (
        <p id={`${id}-hint`} className={told ? 'error' : 'small faint'} role={told ? 'alert' : undefined}>
          {told ?? `At least ${MIN_PASSWORD_LENGTH} characters. Three or four words in a row are easy to remember and hard to guess.`}
        </p>
      )}
    </div>
  );
}

/** The address that belongs to a password, so that browsers save the two together. It cannot be changed here. */
export function AddressField({ email, label = 'Email' }: { email: string; label?: string }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input input-fixed" type="email" autoComplete="username" readOnly value={email} />
    </div>
  );
}
