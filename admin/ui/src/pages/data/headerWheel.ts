import { useEffect, type RefObject } from "react";

/** With the pointer on a table's header, the mouse wheel scrolls the table sideways; anywhere else in the table it
 *  scrolls up and down as usual. `again` re-attaches when the table appears later than the component does. */
export function useHeaderWheel(scroller: RefObject<HTMLElement | null>, head: RefObject<HTMLElement | null>, again?: unknown) {
  useEffect(() => {
    const box = scroller.current;
    const header = head.current;
    if (!box || !header) return;
    const onWheel = (e: WheelEvent) => {
      if (box.scrollWidth <= box.clientWidth) return; // nothing to scroll sideways: leave the wheel alone
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.clientWidth : 1;
      const delta = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
      if (!delta) return;
      e.preventDefault();
      box.scrollLeft += delta;
    };
    header.addEventListener("wheel", onWheel, { passive: false });
    return () => header.removeEventListener("wheel", onWheel);
  }, [scroller, head, again]);
}
