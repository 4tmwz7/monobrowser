// Shared film-grain overlay for internal pages, popups and the start page. The tile has an explicit size and repeats,
// so the SVG filter is rasterised once (160x160, one octave) instead of for the whole viewport.
export const NOISE_TILE_PX = 160;

export const NOISE_BACKGROUND =
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${NOISE_TILE_PX}' height='${NOISE_TILE_PX}'%3E` +
  `%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.95' numOctaves='1' stitchTiles='stitch'/%3E%3C/filter%3E` +
  `%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E") 0 0 / ${NOISE_TILE_PX}px ${NOISE_TILE_PX}px repeat`;
