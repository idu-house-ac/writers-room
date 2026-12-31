import type { ReactNode } from 'react';
import { Menu } from '../components/Menu';
import { MOD } from './Toolbar';

/** What is done with the script as a whole. An entry that is null is not for this person, or there is nothing that it could show. */
export function FileMenu(props: { loaded: boolean; onTitlePage: (() => void) | null; onPageSetup: (() => void) | null; onDownload: () => void; onPrint: () => void; onReadingLink: (() => void) | null }) {
  return (
    <Menu
      label="File"
      disabled={!props.loaded}
      trigger={
        <span>
          File <span aria-hidden="true">▾</span>
        </span>
      }
    >
      {(close) => {
        const item = (words: ReactNode, work: (() => void) | null) =>
          work && (
            <button type="button" role="menuitem" onClick={() => (close(), work())}>
              {words}
            </button>
          );
        const line = <div role="separator" className="menu-line" />;
        return (
          <>
            {item('Title page…', props.onTitlePage)}
            {item('Page setup…', props.onPageSetup)}
            {(props.onTitlePage || props.onPageSetup) && line}
            {item(
              <span>
                Download…
                <span className="small muted">PDF, Final Draft, Fountain</span>
              </span>,
              props.onDownload,
            )}
            {item(
              <>
                Print… <kbd>{MOD}+P</kbd>
              </>,
              props.onPrint,
            )}
            {props.onReadingLink && line}
            {item('Reading link…', props.onReadingLink)}
          </>
        );
      }}
    </Menu>
  );
}
