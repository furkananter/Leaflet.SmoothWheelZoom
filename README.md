# Leaflet.SmoothWheelZoom

Smooth wheel zoom for Leaflet 1.x, with the feel of Google Maps.

- Zoom stays anchored to the point under the cursor.
- Frame rate independent easing (same feel at 60 Hz and 144 Hz), always lands exactly on the target zoom.
- Mouse wheels, two finger trackpad scrolling and trackpad pinch are detected and each handled appropriately. Pinch follows the fingers 1:1.
- Wheel steps are counted in notches, so speed is consistent across browsers, operating systems and display scaling.
- Respects `minZoom`, `maxZoom`, `maxBounds`, `zoomSnap` and `zoomDelta`.
- Gets out of the way of `setView`, `flyTo`, dragging and the built-in zoom animations.

### Usage

```js
var map = L.map('map', {
  smoothWheelZoom: true,   // true (zoom to cursor) | 'center' | false
  smoothSensitivity: 1,    // zoom speed multiplier
  smoothZoomDuration: 250, // settle time in ms after one wheel notch
  zoomSnap: 0,             // see "Zoom snapping"
});
```

The built-in `scrollWheelZoom` handler is turned off automatically while `smoothWheelZoom` is enabled.
`map.smoothWheelZoom.disable()` and `.enable()` work like any other Leaflet handler.

With a bundler:

```js
import L from 'leaflet';
import 'leaflet-smooth-zoom';
```

### Zoom snapping

- `zoomSnap: 0`: free fractional zoom. One wheel notch is 1/3 of a zoom level.
- `zoomSnap: 1` (Leaflet default): one wheel notch animates `zoomDelta` levels and the map always settles on a whole
  zoom level, so raster tiles stay sharp. Trackpad gestures follow the fingers and glide to the nearest level when they stop.

![demo](./demo_gif/demo.gif "demo")
