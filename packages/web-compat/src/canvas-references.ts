/** Reorder available media only. Old order entries cannot add or resurrect a reference. */
export function orderedCanvasRefs(
  ids: readonly (string | null | undefined)[],
  order?: readonly string[],
) {
  const available = new Set(ids.filter((id): id is string => !!id));
  const chosen = (order ?? []).filter((id) => available.delete(id));
  return [...chosen, ...available];
}
