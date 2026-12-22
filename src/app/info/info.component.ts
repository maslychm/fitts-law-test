import { AfterViewInit, Component, ElementRef, EventEmitter, OnDestroy, Output, ViewChild, signal } from '@angular/core';
import { AppService } from '../app.service';
import { SessionType } from '../session-type';
import { ReferenceMeasurement, calibrateScreen, readDisplay, readViewport, sameDisplay } from '../screen-calibration';

@Component({
  standalone: false,
  selector: 'app-info',
  templateUrl: 'info.component.html',
  styleUrls: ['./info.component.scss']
})
export class InfoComponent implements AfterViewInit, OnDestroy {
    @Output() sessionSelected = new EventEmitter<SessionType>();
    @ViewChild('calibrationReference', { static: true }) calibrationReference: ElementRef<HTMLElement>;
    readonly referenceWidth = signal(Math.min(280, readViewport().width * 0.75));
    readonly referenceLength = signal<number | null>(null);
    readonly calibrationNotice = signal('');
    private readonly measurement = signal<ReferenceMeasurement | null>(null);
    private referenceObserver: ResizeObserver;
    private displayQuery: MediaQueryList;
    private readonly handleDisplayChange = () => {
        this.referenceWidth.set(Math.min(280, readViewport().width * 0.75));
        this.checkMeasurement();
    };
    participantCategories = [
        'Yourself',
        'Someone like you',
        'Someone NOT like you',
        'Optional participant'
    ];
    deviceTypes = [
        'mouse',
        'touchpad',
        'touchscreen (finger)',
        'stylus',
        'trackball',
        'pointing stick',
        'joystick',
        'other'
    ];
    experienceTypes = [
        '1=Never used this pointing device before today',
        '2=Used a device like this in the past, but not in the last year',
        '3=Have used this pointing device occasionally in the last year',
        '4=Use this pointing device frequently (at least once a week) but not every time',
        '5=This is the main kind of pointing device I use (use every day)'
    ];
    info = {
        participantId: '',
        participantCategory: '',
        device: '',
        deviceDetails: '',
        experience: '',
        deviceOrder: null as number | null
    };
    constructor(private appService: AppService) {
        const previous = this.appService.info;
        if (previous) {
            this.info = {
                participantId: previous.participantId,
                participantCategory: previous.participantCategory,
                device: previous.device,
                deviceDetails: previous.deviceDetails,
                experience: previous.experience,
                deviceOrder: previous.deviceOrder
            };
        }
    }

    ngAfterViewInit() {
        window.addEventListener('resize', this.handleDisplayChange);
        window.visualViewport?.addEventListener('resize', this.handleDisplayChange);
        screen.orientation?.addEventListener('change', this.handleDisplayChange);
        this.referenceObserver = new ResizeObserver(() => this.checkMeasurement());
        this.referenceObserver.observe(this.calibrationReference.nativeElement);
        this.watchPixelRatio();
    }

    ngOnDestroy() {
        window.removeEventListener('resize', this.handleDisplayChange);
        window.visualViewport?.removeEventListener('resize', this.handleDisplayChange);
        screen.orientation?.removeEventListener('change', this.handleDisplayChange);
        this.referenceObserver?.disconnect();
        this.displayQuery?.removeEventListener('change', this.handleDisplayChange);
    }

    private watchPixelRatio() {
        this.displayQuery?.removeEventListener('change', this.handleDisplayChange);
        this.displayQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
        this.displayQuery.addEventListener('change', this.handleDisplayChange);
    }

    measureReference(centimeters: number | null) {
        this.referenceLength.set(centimeters);
        this.calibrationNotice.set('');
        this.measurement.set(Number.isFinite(centimeters) && centimeters > 0 ? {
            pixels: this.calibrationReference.nativeElement.getBoundingClientRect().width,
            centimeters,
            display: readDisplay()
        } : null);
        this.watchPixelRatio();
    }

    private measurementIsCurrent(measurement: ReferenceMeasurement): boolean {
        const width = this.calibrationReference.nativeElement.getBoundingClientRect().width;
        return sameDisplay(measurement.display, readDisplay()) && Math.abs(width - measurement.pixels) < 0.01;
    }

    private checkMeasurement() {
        const measurement = this.measurement();
        if (measurement && !this.measurementIsCurrent(measurement)) {
            this.measurement.set(null);
            this.referenceLength.set(null);
            this.calibrationNotice.set('The reference line or display changed. Measure the line again.');
        }
    }

    private getCalibration() {
        const measurement = this.measurement();
        return measurement && this.measurementIsCurrent(measurement)
            ? calibrateScreen(measurement) : null;
    }

    get canStartDemo(): boolean {
        return this.getCalibration() !== null;
    }

    get canStartFormal(): boolean {
        return this.canStartDemo &&
            Boolean(this.info.participantId.trim() && this.info.participantCategory && this.info.device && this.info.deviceDetails.trim()) &&
            (this.info.deviceOrder === null || (Number.isInteger(this.info.deviceOrder) && this.info.deviceOrder > 0));
    }

    demo() {
        if (this.canStartDemo) {
            this.startSession('demo');
        }
    }
    next() {
        if (this.canStartFormal) {
            this.startSession('formal');
        }
    }
    private startSession(sessionType: SessionType) {
        const calibration = this.getCalibration();
        if (!calibration) {
            this.checkMeasurement();
            return;
        }
        this.appService.calibration = calibration;
        this.appService.runAverages = [];
        this.appService.userAverage = {};
        this.appService.info = {
            ...this.info,
            participantId: this.info.participantId.trim(),
            deviceDetails: this.info.deviceDetails.trim(),
            screenWidth: calibration.display.width,
            screenHeight: calibration.display.height,
            devicePixelRatio: calibration.display.pixelRatio,
            pixelsPerCm: calibration.pixelsPerCm
        };
        this.sessionSelected.emit(sessionType);
    }
}
