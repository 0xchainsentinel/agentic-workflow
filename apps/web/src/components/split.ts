/** On narrow screens the list and detail panes are stacked: bring the detail into view after a pick. */
export function revealDetail(el: HTMLElement | null) {
  if (el && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 899px)').matches)
    requestAnimationFrame(() => el.scrollIntoView({ block: 'start', behavior: 'smooth' }));
}
