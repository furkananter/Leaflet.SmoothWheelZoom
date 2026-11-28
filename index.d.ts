import * as L from "leaflet";

declare module "leaflet" {
  interface MapOptions {
    /**
     * Smooth wheel / trackpad zoom. `'center'` zooms to the center of the view
     * instead of the pointer. Enabling it turns `scrollWheelZoom` off. Default `true`.
     */
    smoothWheelZoom?: boolean | "center";
    /** Zoom speed multiplier. Default `1`. */
    smoothSensitivity?: number;
    /** Approximate settle time in milliseconds after one wheel notch. Default `250`. */
    smoothZoomDuration?: number;
  }

  interface Map {
    smoothWheelZoom: Handler;
  }

  namespace Map {
    class SmoothWheelZoom extends Handler {}
  }
}
