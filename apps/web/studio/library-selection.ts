import { MAX_ASSET_SELECTION } from "@fumiao/original-api/asset-limits";

export function assetSelectionScope(keys: string[], visible: string[]) {
  const selection = new Set(keys);
  const scope = new Set(visible);
  let count = 0;
  for (const key of selection) if (scope.has(key)) count++;
  const capacity = Math.min(
    scope.size,
    Math.max(0, MAX_ASSET_SELECTION - (selection.size - count)),
  );
  return { count, capacity, all: count > 0 && count >= capacity };
}

export function allAssetsSelected(keys: string[], visible: string[]) {
  return assetSelectionScope(keys, visible).all;
}

export function selectAllAssets(keys: string[], visible: string[]) {
  if (!assetSelectionScope(keys, visible).all)
    return [...new Set([...keys, ...visible])].slice(0, MAX_ASSET_SELECTION);
  const scope = new Set(visible);
  return keys.filter((key) => !scope.has(key));
}
