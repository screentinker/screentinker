// Slide numbers change on reorder. Only the id belongs in a deep link.
export function slideSourceUrl(source, includeSlide = true) {
  return '#/slides?deck=' + encodeURIComponent(source.deck_id) + (includeSlide ? '&slide=' + encodeURIComponent(source.slide_id) : '');
}
