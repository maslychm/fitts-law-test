import { Injectable } from '@angular/core';
import { createSummaryCsv } from './summary';
import { ScreenCalibration } from './screen-calibration';

@Injectable()
export class AppService {
    info = null;
    runAverages = [];
    userAverage = {};
    calibration: ScreenCalibration | null = null;

    getPixels(cmValue: number): number {
        return this.calibration.pixelsPerCm * cmValue;
    }

    getCms(pixelsValue: number): number {
        return pixelsValue / this.calibration.pixelsPerCm;
    }

    downloadSummaryCsv() {
        const csv = createSummaryCsv(this.info || {}, this.runAverages || [], this.userAverage || {});
        const participantId = this.info?.participantId || 'demo';
        this.saveBlob(csv, `${participantId}-summary.csv`, 'text/csv;charset=utf-8');
    }

    private saveBlob(contents: string, filename: string, type: string) {
        const url = URL.createObjectURL(new Blob([contents], { type }));
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
    }
}
