export function directMediaURL(source: string) {
  return source + (source.includes("?") ? "&" : "?") + "delivery=direct";
}
