import { useLayoutEffect, useRef } from 'react';
import type { Annotation } from '../shared.ts';

/** Width in CSS pixels of the column beside each page in side-by-side mode. */
export const COMPARE_GUTTER = 340;
export const COMPARE_STORAGE = 'papilot:pdf-compare';

/** Side-by-side notes: every note on a page shown in full in a column to the
 *  right of the page, level with the line it marks. Cards that would overlap
 *  are pushed down, so a dense page reads as one column of notes. */
export function CompareGutter({ notes, active, onSelect }: {
  notes: { note: Annotation; number: number }[];
  active?: string | null;
  onSelect: (note: Annotation) => void;
}) {
  const column = useRef<HTMLDivElement>(null);
  const sorted = [...notes].sort((a, b) => a.note.rect[1] - b.note.rect[1] || a.note.rect[0] - b.note.rect[0]);
  useLayoutEffect(() => {
    const box = column.current; if (!box) return;
    const place = () => {
      const height = box.clientHeight; let bottom = 0;
      for (const card of box.querySelectorAll<HTMLElement>('.compare-card')) {
        const wanted = Number(card.dataset.top) * height, top = Math.max(wanted, bottom);
        card.style.top = `${top}px`; bottom = top + card.offsetHeight + 6;
      }
    };
    place();
    const observer = new ResizeObserver(place); observer.observe(box);
    return () => observer.disconnect();
  });
  if (!sorted.length) return null;
  return <div ref={column} className="compare-gutter" style={{ width: COMPARE_GUTTER }}>
    {sorted.map(({ note, number }) => <button type="button" key={note.id} className={'compare-card' + (active === note.id ? ' active' : '')}
      data-note={note.id} data-top={note.rect[1]} onClick={() => onSelect(note)}>
      {number > 0 && <span className="compare-card-number">{number}</span>}
      <span className="compare-card-text">{note.comment}</span>
    </button>)}
  </div>;
}
