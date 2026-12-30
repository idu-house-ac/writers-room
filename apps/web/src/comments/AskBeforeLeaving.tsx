import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { UNSAFE_NavigationContext as Navigation, useLocation, type Navigator } from 'react-router';
import { LeaveDialog } from '../components/LeaveDialog';
import { LEAVING, type PageBehind } from '../lib/signOut';
import type { HalfWritten } from './useUnsent';

const LOOK_AGAIN_MS = 200;

/** For the buttons Back and Forward of the browser. This listens from the start, because it has to hear of them before the router does. */
let onStep: ((event: Event) => void) | null = null;
window.addEventListener('popstate', (event) => onStep?.(event), true);

/**
 * Around a page with comments. What is half-written in them is only in this page, so nobody signs out, goes to another page
 * or loads this one again without being asked. The router has a question of its own (useBlocker), but only for apps that
 * give all their pages to it as a list. So the links in here get a navigator that asks first.
 */
export function AskBeforeLeaving({ halfWritten, covered, children }: { halfWritten: Readonly<HalfWritten>; covered: boolean; children: ReactNode }) {
  const navigation = useContext(Navigation);
  const here = useLocation();
  const [asking, setAsking] = useState<{ comment: string; go: () => void } | null>(null);

  const asksFirst = useMemo(() => {
    const { navigator } = navigation;
    const ask =
      (go: Navigator['push']): Navigator['push'] =>
      (to, ...more) => {
        const isHere = new URL(navigator.createHref(to), location.href).pathname === location.pathname;
        if (isHere || !halfWritten.current) go(to, ...more);
        else setAsking({ comment: halfWritten.current, go: () => go(to, ...more) });
      };
    return { ...navigation, navigator: { ...navigator, push: ask(navigator.push), replace: ask(navigator.replace) } };
  }, [navigation, halfWritten]);

  /** The number of this page among those that the browser can go back to. The router keeps it there. */
  const number = useRef(0);
  useEffect(() => void (number.current = history.state?.idx), [here]);
  useEffect(() => {
    let leaves = false;
    // The browser has gone already. So it goes back to this page first, and the router hears nothing of it.
    onStep = (event) => {
      const steps = history.state?.idx - number.current;
      if (leaves || !steps || !halfWritten.current || location.pathname === here.pathname) return;
      event.stopImmediatePropagation();
      history.go(-steps);
      const go = () => {
        leaves = true;
        history.go(steps);
      };
      setAsking({ comment: halfWritten.current, go });
    };
    const onUnload = (event: Event) => halfWritten.current && event.preventDefault();
    const onSignOut = (event: Event) => void Object.assign((event as CustomEvent<PageBehind>).detail, { comment: halfWritten.current, sending: halfWritten.sending });
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener(LEAVING, onSignOut);
    return () => {
      onStep = null;
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener(LEAVING, onSignOut);
    };
  }, [here.pathname, halfWritten]);

  // It was on its way, and has arrived in the meantime.
  useEffect(() => {
    if (!asking) return;
    const timer = setInterval(() => {
      if (halfWritten.current) return;
      setAsking(null);
      asking.go();
    }, LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [asking, halfWritten]);

  const answer = (leave: boolean) => {
    setAsking(null);
    if (leave) asking?.go();
  };
  return (
    <>
      <Navigation.Provider value={asksFirst}>{children}</Navigation.Provider>
      {asking && <LeaveDialog behind={{ titles: [], inPage: false, comment: asking.comment }} signsOut={false} covered={covered} onAnswer={answer} />}
    </>
  );
}
