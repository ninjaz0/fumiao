export function textContrast(colors: string[]) {
  const [fg, bg] = colors.map(rgb => {
    const [r, g, b] = rgb.match(/[\d.]+/g)!.map(value => {
      const c = Number(value) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  });
  return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
}
