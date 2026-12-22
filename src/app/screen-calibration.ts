export interface DisplayState {
    width: number;
    height: number;
    pixelRatio: number;
    visualScale: number;
    orientationAngle: number | null;
}

export interface ReferenceMeasurement {
    pixels: number;
    centimeters: number;
    display: DisplayState;
}

export interface ScreenCalibration {
    pixelsPerCm: number;
    display: DisplayState;
}

export function readDisplay(): DisplayState {
    return {
        width: screen.width,
        height: screen.height,
        pixelRatio: window.devicePixelRatio,
        visualScale: window.visualViewport?.scale ?? 1,
        orientationAngle: screen.orientation?.angle ?? null
    };
}

export function sameDisplay(a: DisplayState, b: DisplayState): boolean {
    return a.width === b.width && a.height === b.height && a.pixelRatio === b.pixelRatio &&
        a.visualScale === b.visualScale && a.orientationAngle === b.orientationAngle;
}

export function calibrateScreen(measurement: ReferenceMeasurement): ScreenCalibration | null {
    const { width, height, pixelRatio, visualScale } = measurement.display;
    const values = [width, height, pixelRatio, visualScale, measurement.pixels, measurement.centimeters];
    if (!values.every(value => Number.isFinite(value) && value > 0)) {
        return null;
    }
    const pixelsPerCm = measurement.pixels / measurement.centimeters;
    if (!Number.isFinite(pixelsPerCm) || pixelsPerCm <= 0) {
        return null;
    }
    return { pixelsPerCm, display: measurement.display };
}

export function readViewport() {
    const visual = window.visualViewport;
    return {
        width: visual?.width ?? document.documentElement.clientWidth,
        height: visual?.height ?? document.documentElement.clientHeight,
        left: visual?.offsetLeft ?? 0,
        top: visual?.offsetTop ?? 0
    };
}
