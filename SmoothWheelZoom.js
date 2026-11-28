/*
 * Leaflet.SmoothWheelZoom
 * Smooth, cursor anchored wheel / trackpad zoom for Leaflet 1.x.
 */
(function (factory) {
    if (typeof define === 'function' && define.amd) {
        define(['leaflet'], factory);
    } else if (typeof module === 'object' && module.exports) {
        module.exports = factory(require('leaflet'));
    } else {
        factory(window.L);
    }
}(function (L) {
    'use strict';

    L.Map.mergeOptions({
        // @option smoothWheelZoom: Boolean|String = true
        // Whether the map can be zoomed smoothly with the mouse wheel / trackpad.
        // If passed `'center'`, it zooms to the center of the view regardless of
        // where the pointer is. Enabling it turns the built-in `scrollWheelZoom` off.
        smoothWheelZoom: true,

        // @option smoothSensitivity: Number = 1
        // Zoom speed multiplier (mouse wheel and two finger scroll).
        smoothSensitivity: 1,

        // @option smoothZoomDuration: Number = 250
        // Approximate time in milliseconds the map takes to settle after one wheel notch.
        smoothZoomDuration: 250
    });

    var LOG2E = Math.LOG2E;

    // Zoom levels per mouse wheel notch when zoom snapping is off.
    var WHEEL_STEP = 1 / 3;
    // Zoom levels per pixel of two finger trackpad scrolling.
    var SCROLL_RATE = 1 / 200;
    // Pinch (ctrl + wheel) events encode the scale factor as exp(-deltaY / 100),
    // so this rate makes the map follow the fingers 1:1.
    var PINCH_RATE = LOG2E / 100;

    // A pause this long between wheel events starts a new gesture (ms).
    var GESTURE_GAP = 400;
    // How long after the last event the zoom snaps to `zoomSnap` (ms).
    var SNAP_DELAY = 120;
    // How long after the last event a settled animation is finished (ms).
    var END_DELAY = 160;
    // Distance to the target below which the animation lands exactly on it.
    var EPSILON = 0.0005;

    function now() {
        return (window.performance && performance.now) ? performance.now() : Date.now();
    }

    function clamp(value, limit) {
        return Math.max(-limit, Math.min(limit, value));
    }

    L.Map.SmoothWheelZoom = L.Handler.extend({

        addHooks: function () {
            var map = this._map;

            // The built-in handler would fight over the same events.
            if (map.scrollWheelZoom && map.scrollWheelZoom.enabled()) {
                map.scrollWheelZoom.disable();
                this._disabledBuiltIn = true;
            }

            L.DomEvent.on(map._container, 'wheel', this._onWheel, this);
        },

        removeHooks: function () {
            var map = this._map;

            L.DomEvent.off(map._container, 'wheel', this._onWheel, this);
            this._finish();

            // Hand wheel zoom back to the built-in handler, unless the map is being removed.
            if (this._disabledBuiltIn) {
                this._disabledBuiltIn = false;
                if (map.scrollWheelZoom && this._isAlive()) { map.scrollWheelZoom.enable(); }
            }
        },

        _onWheel: function (e) {
            var map = this._map;

            L.DomEvent.preventDefault(e);
            L.DomEvent.stopPropagation(e);

            // Do not interfere with a running CSS zoom animation (double click, zoom buttons...).
            if (map._animatingZoom || !map._loaded) { return; }

            var time = now();
            var kind = this._classify(e, time);
            var delta = this._zoomDelta(e, kind);

            this._lastEventTime = time;
            if (!delta) { return; }

            if (!this._active) { this._start(); }

            this._kind = this._inputKind = kind;
            this._direction = delta > 0 ? 1 : -1;
            this._goal = this._limit(this._goal + delta);

            // A mouse wheel moves in steps, so it can head for the snapped zoom right away.
            // Trackpads follow the fingers and snap once they stop.
            this._target = (kind === 'wheel') ? this._snap(this._goal) : this._goal;

            if (map.options.smoothWheelZoom !== 'center') {
                // Derived from our own exact center / zoom rather than from the map, whose
                // pixel origin is rounded: that rounding would add up to a visible drift.
                var point = map.mouseEventToContainerPoint(e);
                var offset = point.subtract(map.getSize()._divideBy(2));
                this._anchorPoint = point;
                this._anchorLatLng = map.unproject(map.project(this._center, this._zoom)._add(offset), this._zoom);
            }
        },

        // Tells apart a stepped mouse wheel ('wheel'), two finger trackpad
        // scrolling ('scroll') and a trackpad pinch ('pinch').
        _classify: function (e, time) {
            var legacy = e.wheelDeltaY;
            var stepped = e.deltaMode !== 0 ||
                (legacy !== undefined ? (legacy !== 0 && legacy % 120 === 0) : Math.abs(e.deltaY) >= 50);

            if (e.ctrlKey) {
                // ctrl + a real mouse wheel is not a pinch.
                return (stepped && (e.deltaMode !== 0 || Math.abs(e.deltaY) >= 50)) ? 'wheel' : 'pinch';
            }
            if (e.deltaMode !== 0) { return 'wheel'; }

            // Within one gesture a trackpad stays a trackpad, even if a delta
            // happens to look like a wheel notch.
            if (!stepped || (this._inputKind === 'scroll' && time - this._lastEventTime < GESTURE_GAP)) {
                return 'scroll';
            }
            return 'wheel';
        },

        // Converts a wheel event to a change in zoom levels (positive zooms in).
        _zoomDelta: function (e, kind) {
            var options = this._map.options;
            var sensitivity = options.smoothSensitivity;
            var pixels = -e.deltaY;

            if (e.deltaMode === 1) { pixels *= 40; }        // lines
            else if (e.deltaMode === 2) { pixels *= 800; }  // pages

            if (kind === 'pinch') {
                return clamp(pixels * PINCH_RATE, 1);
            }
            if (kind === 'scroll') {
                return clamp(pixels * SCROLL_RATE * sensitivity, 0.75);
            }

            // Mouse wheel: count notches, which is consistent across browsers,
            // operating systems and display scaling, unlike pixel deltas.
            var notches = e.wheelDeltaY ? e.wheelDeltaY / 120 : pixels / 100;
            var step = options.zoomSnap > 0 ? Math.max(options.zoomDelta, options.zoomSnap) : WHEEL_STEP;
            return clamp(notches, 3) * step * sensitivity;
        },

        // Clamps to the zoom range. Unlike `map._limitZoom` this does not snap.
        _limit: function (zoom) {
            var map = this._map;
            return Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), zoom));
        },

        // Snaps to a multiple of `zoomSnap`, favouring the direction of travel.
        _snap: function (zoom) {
            var map = this._map;
            var snap = map.options.zoomSnap;
            if (!(snap > 0)) { return zoom; }

            var q = zoom / snap;
            var nearest = Math.round(q);
            if (Math.abs(q - nearest) > 1e-6) {
                var fraction = q - Math.floor(q);
                var up = this._direction > 0 ? fraction > 0.2 : fraction > 0.8;
                nearest = up ? Math.ceil(q) : Math.floor(q);
            }
            return this._limit(nearest * snap);
        },

        _start: function () {
            var map = this._map;

            // Stop pan inertia / flyTo so they do not fight the zoom.
            map._stop();

            this._active = true;
            this._moved = false;
            this._zoom = this._goal = this._target = map.getZoom();
            this._center = map.getCenter();
            this._anchorPoint = map.getSize()._divideBy(2);
            this._anchorLatLng = this._center;
            this._lastCenter = this._center;
            this._lastZoom = this._zoom;
            this._lastFrameTime = null;

            this._frameId = L.Util.requestAnimFrame(this._onFrame, this);
        },

        _onFrame: function () {
            if (!this._active) { return; }

            var map = this._map;

            // Something else moved the map (setView, flyTo, dragging...): let it win.
            if (map.getZoom() !== this._lastZoom || !map.getCenter().equals(this._lastCenter)) {
                this._finish();
                return;
            }

            var time = now();
            var dt = this._lastFrameTime === null ? 16 : Math.min(time - this._lastFrameTime, 100);
            var idle = time - this._lastEventTime;
            this._lastFrameTime = time;

            if (idle > SNAP_DELAY) {
                // Input stopped: settle on a snapped zoom level.
                this._target = this._goal = this._snap(this._goal);
                this._kind = 'wheel';
            }

            // Frame rate independent exponential ease towards the target.
            // Trackpads are already smooth, so they are followed more tightly.
            var tau = Math.max(this._map.options.smoothZoomDuration, 1) / 3;
            if (this._kind === 'scroll') { tau *= 0.5; }
            else if (this._kind === 'pinch') { tau *= 0.3; }

            var zoom = this._zoom + (this._target - this._zoom) * (1 - Math.exp(-dt / tau));
            if (Math.abs(this._target - zoom) < EPSILON) { zoom = this._target; }

            if (zoom !== this._zoom) {
                this._apply(zoom);
            } else if (idle > END_DELAY) {
                this._finish();
                return;
            }

            this._frameId = L.Util.requestAnimFrame(this._onFrame, this);
        },

        _apply: function (zoom) {
            var map = this._map;
            var center = this._center;

            if (map.options.smoothWheelZoom !== 'center') {
                // Keep the geographic point under the pointer exactly where it is.
                var offset = this._anchorPoint.subtract(map.getSize()._divideBy(2));
                center = map.unproject(map.project(this._anchorLatLng, zoom)._subtract(offset), zoom);
            }

            if (!this._moved) {
                map._moveStart(true, false);
                this._moved = true;
            }

            map._move(center, zoom);

            this._center = center;
            this._zoom = zoom;
            this._lastCenter = map.getCenter();
            this._lastZoom = map.getZoom();
        },

        _isAlive: function () {
            var pane = this._map._mapPane;
            return !!(pane && pane.parentNode);
        },

        _finish: function () {
            if (!this._active) { return; }

            var map = this._map;
            this._active = false;
            this._kind = null;
            L.Util.cancelAnimFrame(this._frameId);

            // Skip the end events if the map is being removed.
            if (this._moved && this._isAlive()) {
                map._moveEnd(true);
            }
            this._moved = false;
        }
    });

    L.Map.addInitHook('addHandler', 'smoothWheelZoom', L.Map.SmoothWheelZoom);

    return L.Map.SmoothWheelZoom;
}));
