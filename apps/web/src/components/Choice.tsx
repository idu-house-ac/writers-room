import type { ReactNode } from 'react';

/** One of several things of which one is chosen, with a line about it. All of them stand in a `fieldset` that says what they are about. */
export function Choice({ name, label, about, checked, onChoose, autoFocus }: { name: string; label: string; about: ReactNode; checked: boolean; onChoose: () => void; autoFocus?: boolean }) {
  return (
    <label className="choice-card">
      <input type="radio" name={name} checked={checked} onChange={onChoose} autoFocus={autoFocus} />
      <span>
        {label}
        <span className="small muted">{about}</span>
      </span>
    </label>
  );
}
