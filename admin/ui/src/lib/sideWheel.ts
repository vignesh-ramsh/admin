/** Give a row that scrolls sideways `ref={sideWheel}` and the mouse wheel scrolls it. At either end, or when everything
 *  fits, the wheel scrolls the page as usual, so the pointer never gets stuck on the row. */
export function sideWheel(el: HTMLElement | null) {
  // React's own onWheel is passive, so it could not stop the page from scrolling along. Adding it twice does nothing.
  el?.addEventListener("wheel", onWheel, { passive: false });
}

export function onWheel(e: WheelEvent) {
  const box = e.currentTarget as HTMLElement;
  if (e.defaultPrevented || e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // zoom, or already sideways
  const room = box.scrollWidth - box.clientWidth;
  if (e.deltaY > 0 ? box.scrollLeft >= room - 1 : box.scrollLeft <= 0) return;
  e.preventDefault();
  box.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.clientWidth : 1);
}
