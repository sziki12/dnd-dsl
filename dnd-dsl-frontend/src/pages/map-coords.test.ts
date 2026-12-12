import { describe, expect, test } from 'vitest';
import {
  DEFAULT_ASPECT,
  MAP_LONG_SIDE,
  MAP_PADDING_RATIO,
  MAX_ZOOM_FACTOR,
  fitViewport,
  mapRectFor,
  normalizedToPixel,
  paddedRect,
  pixelToNormalized,
  resizedViewport,
  viewportCenter,
  viewportFromCenter,
  zoomLimits,
} from './map-coords';

describe('mapRectFor', () => {
  test('no image: a 3:2 rect at the origin with the long side fixed', () => {
    expect(mapRectFor(null)).toEqual({ x: 0, y: 0, width: MAP_LONG_SIDE, height: MAP_LONG_SIDE / DEFAULT_ASPECT });
  });

  test('a wide image keeps its aspect, long side is the width', () => {
    const r = mapRectFor({ width: 4000, height: 3000 });
    expect(r).toEqual({ x: 0, y: 0, width: 1200, height: 900 });
  });

  test('a tall image keeps its aspect, long side is the height', () => {
    const r = mapRectFor({ width: 1000, height: 2000 });
    expect(r).toEqual({ x: 0, y: 0, width: 600, height: 1200 });
  });

  test('the image resolution does not change the size, only the aspect', () => {
    expect(mapRectFor({ width: 400, height: 300 })).toEqual(mapRectFor({ width: 8000, height: 6000 }));
  });

  test('a zero or negative size falls back to the default', () => {
    expect(mapRectFor({ width: 0, height: 100 })).toEqual(mapRectFor(null));
    expect(mapRectFor({ width: 100, height: -5 })).toEqual(mapRectFor(null));
  });
});

describe('paddedRect', () => {
  test('grows every side by the padding ratio of the long side', () => {
    const rect = mapRectFor(null);
    const pad = MAP_PADDING_RATIO * MAP_LONG_SIDE;
    expect(paddedRect(rect)).toEqual({ x: -pad, y: -pad, width: rect.width + 2 * pad, height: rect.height + 2 * pad });
  });

  test('the padding is the same on a tall map', () => {
    const rect = mapRectFor({ width: 1, height: 2 });
    const padded = paddedRect(rect);
    expect(padded.x).toBe(-MAP_PADDING_RATIO * MAP_LONG_SIDE);
    expect(padded.y).toBe(-MAP_PADDING_RATIO * MAP_LONG_SIDE);
  });
});

describe('fitViewport', () => {
  const padded = paddedRect(mapRectFor(null));

  test('shows the whole rect, limited by the tighter dimension', () => {
    const container = { width: 1000, height: 500 };
    const vp = fitViewport(container, padded);
    expect(vp.zoom).toBeCloseTo(Math.min(1000 / padded.width, 500 / padded.height));
    // Both corners land inside the container.
    const left = vp.x + padded.x * vp.zoom;
    const right = vp.x + (padded.x + padded.width) * vp.zoom;
    const top = vp.y + padded.y * vp.zoom;
    const bottom = vp.y + (padded.y + padded.height) * vp.zoom;
    expect(left).toBeGreaterThanOrEqual(-1e-9);
    expect(top).toBeGreaterThanOrEqual(-1e-9);
    expect(right).toBeLessThanOrEqual(container.width + 1e-9);
    expect(bottom).toBeLessThanOrEqual(container.height + 1e-9);
  });

  test('centers the rect in the container', () => {
    const container = { width: 1000, height: 500 };
    const vp = fitViewport(container, padded);
    const center = viewportCenter(vp, container);
    expect(center.x).toBeCloseTo(padded.x + padded.width / 2);
    expect(center.y).toBeCloseTo(padded.y + padded.height / 2);
  });

  test('scales with the container: twice the pane, twice the zoom', () => {
    const small = fitViewport({ width: 500, height: 400 }, padded);
    const big = fitViewport({ width: 1000, height: 800 }, padded);
    expect(big.zoom).toBeCloseTo(small.zoom * 2);
  });

  test('an unmeasured container or empty rect gives a harmless default', () => {
    expect(fitViewport({ width: 0, height: 0 }, padded)).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(fitViewport({ width: 100, height: 100 }, { x: 0, y: 0, width: 0, height: 0 })).toEqual({ x: 0, y: 0, zoom: 1 });
  });
});

describe('zoomLimits', () => {
  test('out to the fit of the padded map, in to a fixed multiple of it', () => {
    const container = { width: 800, height: 600 };
    const padded = paddedRect(mapRectFor(null));
    const { minZoom, maxZoom } = zoomLimits(container, padded);
    expect(minZoom).toBeCloseTo(fitViewport(container, padded).zoom);
    expect(maxZoom).toBeCloseTo(minZoom * MAX_ZOOM_FACTOR);
  });
});

describe('viewportCenter / viewportFromCenter', () => {
  test('round trip', () => {
    const container = { width: 900, height: 700 };
    const vp = { x: -120, y: 35, zoom: 1.7 };
    const back = viewportFromCenter(viewportCenter(vp, container), vp.zoom, container);
    expect(back.x).toBeCloseTo(vp.x);
    expect(back.y).toBeCloseTo(vp.y);
    expect(back.zoom).toBe(vp.zoom);
  });
});

describe('resizedViewport', () => {
  const padded = paddedRect(mapRectFor(null));
  const before = { width: 800, height: 600 };
  const after = { width: 1200, height: 500 };
  const beforeFit = fitViewport(before, padded).zoom;
  const afterFit = fitViewport(after, padded).zoom;

  test('keeps the map-space centre', () => {
    const user = viewportFromCenter({ x: 300, y: 250 }, beforeFit * 3, before);
    const next = resizedViewport(user, before, beforeFit, after, afterFit);
    const center = viewportCenter(next, after);
    expect(center.x).toBeCloseTo(300);
    expect(center.y).toBeCloseTo(250);
  });

  test('keeps the zoom relative to the fit', () => {
    const user = viewportFromCenter({ x: 300, y: 250 }, beforeFit * 3, before);
    const next = resizedViewport(user, before, beforeFit, after, afterFit);
    expect(next.zoom / afterFit).toBeCloseTo(3);
  });

  test('a view that is exactly the fit stays the fit', () => {
    const fitted = fitViewport(before, padded);
    const next = resizedViewport(fitted, before, beforeFit, after, afterFit);
    const expected = fitViewport(after, padded);
    expect(next.zoom).toBeCloseTo(expected.zoom);
    expect(next.x).toBeCloseTo(expected.x);
    expect(next.y).toBeCloseTo(expected.y);
  });

  test('never goes below the fit or above the maximum', () => {
    const tooFar = { x: 0, y: 0, zoom: beforeFit * 0.5 };
    expect(resizedViewport(tooFar, before, beforeFit, after, afterFit).zoom).toBeCloseTo(afterFit);
    const tooClose = { x: 0, y: 0, zoom: beforeFit * 100 };
    expect(resizedViewport(tooClose, before, beforeFit, after, afterFit).zoom).toBeCloseTo(afterFit * MAX_ZOOM_FACTOR);
  });

  test('a collapsed container does not produce NaN', () => {
    const next = resizedViewport({ x: 0, y: 0, zoom: 1 }, before, beforeFit, { width: 0, height: 0 }, 0);
    expect(Number.isFinite(next.x) && Number.isFinite(next.y) && Number.isFinite(next.zoom)).toBe(true);
  });
});

describe('normalized positions', () => {
  const rect = mapRectFor({ width: 4, height: 3 });

  test('round trip through the map rect', () => {
    const p = normalizedToPixel(rect, 0.25, 0.75);
    expect(p).toEqual({ x: 300, y: 675 });
    expect(pixelToNormalized(rect, p.x, p.y)).toEqual({ x: 0.25, y: 0.75 });
  });

  test('the same fractions land on the same spot of the image whatever the pane size', () => {
    // The rect no longer depends on the container, so a saved position is stable across resizes.
    expect(normalizedToPixel(mapRectFor({ width: 4, height: 3 }), 0.5, 0.5)).toEqual({ x: 600, y: 450 });
  });

  test('an empty rect does not divide by zero', () => {
    expect(pixelToNormalized({ x: 0, y: 0, width: 0, height: 0 }, 5, 5)).toEqual({ x: 0, y: 0 });
  });
});
