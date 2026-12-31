import { useEffect, useState } from 'react';
import { isEmptyTitlePage, type TitlePage } from '@writers-room/shared';
import type { ScriptDoc } from '@writers-room/shared/script';

/** The title page as it is now; null as long as nothing is written on it. */
export function useTitlePage(script: ScriptDoc): TitlePage | null {
  const [page, setPage] = useState(() => script.titlePage());
  useEffect(() => {
    const look = () => setPage(script.titlePage());
    look();
    return script.onTitlePage(look);
  }, [script]);
  return isEmptyTitlePage(page) ? null : page;
}
