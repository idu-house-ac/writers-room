import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/courier-prime/400.css';
import '@fontsource/courier-prime/700.css';
import '@fontsource/courier-prime/400-italic.css';
import '@fontsource/courier-prime/700-italic.css';
import { applyTheme, loadTheme, showReadersTheme } from './lib/theme';
import './styles.css';
import './styles/accounts.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { isReadingPath } from './reading/kept';

const reading = isReadingPath(location.pathname);
if (reading) showReadersTheme();
else applyTheme(loadTheme());

const root = createRoot(document.getElementById('root')!);
// Whoever opens a reading link, often on a phone, does not wait for the editor, and the page knows nothing about accounts.
(reading ? import('./pages/Reading').then((page) => page.ReadingPage) : import('./App').then((page) => page.App)).then(
  (Page) =>
    root.render(
      <StrictMode>
        <Page />
      </StrictMode>,
    ),
  (error: unknown) => {
    console.error(error);
    root.render(
      <main className="page stack" style={{ alignItems: 'flex-start' }}>
        <p role="alert">This page could not be loaded. Look whether you are online.</p>
        <button className="btn btn-primary" onClick={() => location.reload()}>
          Try again
        </button>
      </main>,
    );
  },
);
