import { useId } from 'react';
import { titleOf, type TitlePage } from '@writers-room/shared';

/** A quiet line above page 1. It lies outside of the script: the pages begin where they always do, and it is not printed. */
export function TitleLine(props: { page: TitlePage | null; title: string; canEdit: boolean; /** As wide as the page below it. */ width: string; /** In focus mode there is only its room, so that the script does not jump. */ hidden: boolean; onOpen: () => void }) {
  const { page, title, canEdit, width, onOpen } = props;
  const words = useId();
  const names = page?.authors.split('\n').filter((name) => name.trim());
  if (props.hidden) return <div className="title-line" style={{ width }} />;
  return (
    <div className="title-line small" style={{ width }}>
      <span className="truncate" id={words}>
        {page ? `Title page: ${[titleOf({ title, titlePage: page }), ...names!].join(', ')}` : 'No title page yet'}
      </span>
      {(page || canEdit) && (
        <button className="btn btn-ghost btn-sm" onClick={onOpen} aria-describedby={words}>
          {!page ? 'Add one' : canEdit ? 'Change' : 'Show'}
        </button>
      )}
    </div>
  );
}
