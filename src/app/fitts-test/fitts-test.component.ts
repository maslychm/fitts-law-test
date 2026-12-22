import { AfterViewInit, Component, EventEmitter, HostListener, Input, OnDestroy, OnInit, Output, signal } from '@angular/core';
import * as d3 from 'd3';
import { AppService } from '../app.service';
import { SessionType } from '../session-type';
import { readDisplay, readViewport, sameDisplay } from '../screen-calibration';

export class Coordinate {
    x = 0;
    y = 0;
    constructor(x, y) {
        this.x = x;
        this.y = y;
    }
}

export interface DataItem {
    direction: Direction;
    sourceIndex: number;
    targetIndex: number;
    ticks: number;
    targetHit: boolean;
    angle: Clock;
    timestamp: string;
    run: string;
    targetDiameter: number;
    distance: number;
    phase: SessionType | 'practice';
}

type DataAverage = ReturnType<typeof summarizeMovements> & {
    run: string;
    targetDiameter: number;
    oppositeDistance: number;
    otherDistance: number;
};

export enum Direction {
    Horizontal = 'Horizontal',
    Vertical = 'Vertical',
    Diagonal = 'Diagonal',
    Other = 'Other'
}

export enum Clock {
    clockwise = 'Clockwise',
    antiClockwise = 'Anti-Clockwise'
}

function mean(values: number[]): number {
    return values.length
        ? values.reduce((total, value) => total + value, 0) / values.length
        : Number.NaN;
}

function summarizeAttempts(data: DataItem[]) {
    const hits = data.filter(item => item.targetHit);
    const misses = data.length - hits.length;
    return {
        averageTicks: mean(hits.map(item => item.ticks)),
        hits: hits.length,
        misses,
        hitPercentage: (hits.length / data.length) * 100,
        missPercentage: (misses / data.length) * 100
    };
}

function summarizeMovements(data: DataItem[]) {
    const overall = summarizeAttempts(data);
    const vertical = summarizeAttempts(data.filter(item => item.direction === Direction.Vertical));
    const horizontal = summarizeAttempts(data.filter(item => item.direction === Direction.Horizontal));
    const diagonal = summarizeAttempts(data.filter(item => item.direction === Direction.Diagonal));
    const other = summarizeAttempts(data.filter(item => item.direction === Direction.Other));

    return {
        ...overall,
        averageVerticalTicks: vertical.averageTicks,
        averageHorizontalTicks: horizontal.averageTicks,
        averageDiagonalTicks: diagonal.averageTicks,
        averageOtherTicks: other.averageTicks,
        verticalHits: vertical.hits,
        verticalMisses: vertical.misses,
        horizontalHits: horizontal.hits,
        horizontalMisses: horizontal.misses,
        diagonalHits: diagonal.hits,
        diagonalMisses: diagonal.misses,
        otherHits: other.hits,
        otherMisses: other.misses,
        verticalHitPercentage: vertical.hitPercentage,
        verticalMissPercentage: vertical.missPercentage,
        horizontalHitPercentage: horizontal.hitPercentage,
        horizontalMissPercentage: horizontal.missPercentage,
        diagonalHitPercentage: diagonal.hitPercentage,
        diagonalMissPercentage: diagonal.missPercentage,
        otherDirectionHitPercentage: other.hitPercentage,
        otherDirectionMissPercentage: other.missPercentage
    };
}

export type TestScreen =
    'practice-intro' |
    'countdown' |
    'running' |
    'run-complete' |
    'run-intro' |
    'session-complete';

interface Config {
    targetDiameterCM: number;
    oppositeDistanceCM: number;
}

@Component({
    standalone: false,
    selector: 'app-fitts-test',
    templateUrl: './fitts-test.component.html',
    styleUrls: ['./fitts-test.component.scss']
})
export class FittsTestComponent implements AfterViewInit, OnDestroy, OnInit {
    @Input() sessionType: SessionType = 'formal';
    @Output() viewResults = new EventEmitter<void>();
    @Output() returnToSetup = new EventEmitter<void>();
    svgAreaId = 'svg-work-area' + Math.floor(Math.random() * 10e6);
    currentRadius = 50;
    // Include physical padding around the targets so antialiased edges remain visible at any calibration scale.
    private readonly svgPaddingCM = 0.05;
    get svgPadding(): number {
        return this.appService.getPixels(this.svgPaddingCM);
    }
    baseRadius = null;
    svgElem;
    dim;
    pageCenter;
    fittCircles: Array<d3.Selection<any, any, any, any>> = [];
    private targetCoordinates: Coordinate[] = [];
    private previousTargetIndex: number | null = null;
    color = '#3498db';
    testInProgress = false;
    currentIndexActive = null;
    dir = 1;
    clickCounter = 0;
    isPracticeRun = true;
    screen = signal<TestScreen>('practice-intro');
    readonly viewport = signal(readViewport());
    readonly displayChanged = signal(false);
    readonly runInterrupted = signal(false);
    requiredViewportSize = 0;
    private displayQuery: MediaQueryList;
    private readonly handleViewportChange = () => this.refreshViewport();
    currentPerformanceTick: number | null = null;
    currentDataSet: DataItem[] = [];
    overallDataSet: DataItem[] = [];
    overallAverages: DataAverage[] = [];
    currentTestCount = -1;
    maxTicks = 3;
    countdownTick = signal(this.maxTicks);
    countdownInterval: number | null = null;
    userInfo = null;
    maxTests = 0;
    private readonly standardDiameters = [0.5, 0.8, 1.0, 1.5];
    private readonly standardDistances = [4.2, 4.9, 7.0, 10.0];
    private readonly compactDiameters = [0.5, 0.65, 0.8, 1.0];
    private readonly compactDistances = [2.8, 3.5, 4.2, 4.9];
    private readonly practiceConfig: Config = { targetDiameterCM: 0.9, oppositeDistanceCM: 4.5 };
    private readonly demoConfig: Config = { targetDiameterCM: 0.8, oppositeDistanceCM: 4.2 };
    runConfigurations: Config[] = [];
    private conditionsLocked = false;
    constructor(private appService: AppService) { }
    ngOnInit() {
        this.configureConditions();
        this.userInfo = this.appService.info;
    }
    private configureConditions() {
        const { width, height } = this.viewport();
        const standardSize = Math.max(...this.standardDiameters) + Math.max(...this.standardDistances) + 2 * this.svgPaddingCM;
        const useStandard = Math.min(width, height) >= this.appService.getPixels(standardSize);
        const diameters = useStandard ? this.standardDiameters : this.compactDiameters;
        const distances = useStandard ? this.standardDistances : this.compactDistances;
        this.runConfigurations = this.sessionType === 'demo' ? [this.demoConfig] :
            diameters.flatMap(targetDiameterCM => distances.map(oppositeDistanceCM => ({ targetDiameterCM, oppositeDistanceCM })));
        this.maxTests = this.runConfigurations.length;
        const allConfigs = [this.practiceConfig, ...this.runConfigurations];
        const requiredSizeCm = Math.max(...allConfigs.map(config => config.targetDiameterCM + config.oppositeDistanceCM)) + 2 * this.svgPaddingCM;
        this.requiredViewportSize = this.appService.getPixels(requiredSizeCm);
        this.appService.info.conditionSet = useStandard ? 'standard' : 'compact';
        this.appService.info.viewportWidthCm = this.appService.getCms(width);
        this.appService.info.viewportHeightCm = this.appService.getCms(height);
    }
    ngAfterViewInit() {
        this.svgElem = document.getElementById(this.svgAreaId);
        window.addEventListener('resize', this.handleViewportChange);
        window.visualViewport?.addEventListener('resize', this.handleViewportChange);
        window.visualViewport?.addEventListener('scroll', this.handleViewportChange);
        screen.orientation?.addEventListener('change', this.handleViewportChange);
        this.displayQuery = window.matchMedia(`(resolution: ${this.appService.calibration.display.pixelRatio}dppx)`);
        this.displayQuery.addEventListener('change', this.handleViewportChange);
        this.refreshViewport();
    }
    ngOnDestroy() {
        this.clearCountdown();
        window.removeEventListener('resize', this.handleViewportChange);
        window.visualViewport?.removeEventListener('resize', this.handleViewportChange);
        window.visualViewport?.removeEventListener('scroll', this.handleViewportChange);
        screen.orientation?.removeEventListener('change', this.handleViewportChange);
        this.displayQuery?.removeEventListener('change', this.handleViewportChange);
    }

    get fitsViewport(): boolean {
        const { width, height } = this.viewport();
        return this.requiredViewportSize <= Math.min(width, height);
    }

    private refreshViewport() {
        const previous = this.viewport();
        const current = readViewport();
        const changed = previous.width !== current.width || previous.height !== current.height ||
            previous.left !== current.left || previous.top !== current.top;
        if (changed) {
            this.viewport.set(current);
        }
        this.displayChanged.set(!sameDisplay(this.appService.calibration.display, readDisplay()));
        if (!this.conditionsLocked && !this.displayChanged()) {
            this.configureConditions();
        }
        const stage = this.screen();
        if ((changed || this.displayChanged() || !this.fitsViewport) && (stage === 'countdown' || stage === 'running')) {
            this.interruptRun();
        }
    }

    private interruptRun() {
        this.clearCountdown();
        this.testInProgress = false;
        this.currentDataSet = [];
        this.currentIndexActive = null;
        this.currentPerformanceTick = null;
        this.previousTargetIndex = null;
        this.activateCircle(-1);
        this.runInterrupted.set(true);
        this.screen.set(this.isPracticeRun ? 'practice-intro' : 'run-intro');
    }
    @HostListener('document:pointerdown', ['$event'])
    onPointerDown(event: PointerEvent) {
        if (!this.testInProgress || !event.isPrimary || event.button !== 0) {
            return;
        }
        this.refreshViewport();
        if (!this.testInProgress) {
            return;
        }
        const now = event.timeStamp;
        const elem = event.target;
        const correctClick = elem instanceof Element &&
            elem.classList.contains('fitt-circle') && elem.classList.contains('active');

        // The first successful selection establishes the start of the first measured movement.
        if (this.currentPerformanceTick !== null) {
            this.processClick(correctClick, this.currentIndexActive, now, this.dir);
        }
        if (!correctClick) {
            this.highlightCurrentCircleAsIncorrect();
            return;
        }

        // Reuse the same event time for the end of one movement and the start of the next.
        this.currentPerformanceTick = now;
        this.previousTargetIndex = this.currentIndexActive;
        this.clickCounter += 1;
        if (this.clickCounter === 15) {
            this.clearTest();
            return;
        }

        const nextIndex = this.currentIndexActive + this.dir;
        if (nextIndex < 0 || nextIndex >= this.fittCircles.length) {
            this.dir = -this.dir;
        }
        this.currentIndexActive += this.dir;
        this.activateCircle(this.currentIndexActive);
    }
    startRun() {
        this.refreshViewport();
        const stage = this.screen();
        if ((stage !== 'practice-intro' && stage !== 'run-intro') || this.displayChanged() || !this.fitsViewport) {
            return;
        }
        if (!this.conditionsLocked) {
            // Shuffle the conditions once, so a restarted run retains its assigned condition.
            for (let i = this.runConfigurations.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [this.runConfigurations[i], this.runConfigurations[j]] = [this.runConfigurations[j], this.runConfigurations[i]];
            }
            this.conditionsLocked = true;
        }
        this.runInterrupted.set(false);
        this.processCurrentRadius();
        this.screen.set('countdown');
        this.countdownTick.set(this.maxTicks);
        this.startCountdown();
    }
    processCurrentRadius() {
        this.pickRadius();
        const size = this.dim + (this.svgPadding * 2);
        d3.select(this.svgElem).attr('width', size).attr('height', size);
        this.layoutCurrentCircles();
    }
    pickRadius() {
        const config = this.isPracticeRun ? this.practiceConfig : this.runConfigurations[this.currentTestCount - 1];
        this.currentRadius = this.appService.getPixels(config.targetDiameterCM / 2);
        this.dim = this.appService.getPixels(config.targetDiameterCM + config.oppositeDistanceCM);
        this.baseRadius = (this.dim - (this.currentRadius * 2)) * 0.5;
        this.pageCenter = new Coordinate(this.dim / 2, this.dim / 2);
    }
    private startCountdown() {
        this.clearCountdown();
        this.countdownInterval = window.setInterval(() => {
            this.refreshViewport();
            if (this.screen() !== 'countdown') {
                return;
            }
            this.countdownTick.update(tick => tick - 1);
            if (this.countdownTick() <= 0) {
                this.clearCountdown();
                this.screen.set('running');
                this.setupClickTest();
            }
        }, 1000);
    }
    private clearCountdown() {
        if (this.countdownInterval !== null) {
            window.clearInterval(this.countdownInterval);
            this.countdownInterval = null;
        }
    }
    layoutCurrentCircles() {
        this.fittCircles.forEach(c => (c as d3.Selection<any, any, any, any>).remove());
        this.fittCircles = [];
        this.targetCoordinates = this.getCurrentCircleCoordinates();
        this.targetCoordinates.forEach((c, i) => {
            const circle = d3.select(this.svgElem)
                .append('circle')
                .attr('class', 'fitt-circle')
                .attr('id', `fitt-circle-${i}`)
                .attr('cx', c.x)
                .attr('cy', c.y)
                .attr('r', this.currentRadius)
                .attr('fill', 'rgba(0,0,0,0.05)')
                ;
            this.fittCircles.push(circle);
        });
    }
    getCurrentCircleCoordinates() {
        const angle = 45;
        const hypontenuse = this.baseRadius;
        const xIntercept = hypontenuse * Math.cos(this.toRadians(angle));
        const yIntercept = hypontenuse * Math.sin(this.toRadians(angle));
        const pageCenter = this.pageCenter;

        const circleCoordinates = [
            new Coordinate(this.dim / 2, this.currentRadius),
            new Coordinate(this.dim / 2, this.dim - this.currentRadius),
            new Coordinate(pageCenter.x + xIntercept, pageCenter.y - yIntercept),
            new Coordinate(pageCenter.x - xIntercept, pageCenter.y + yIntercept),
            new Coordinate(this.dim - this.currentRadius, this.dim / 2),
            new Coordinate(this.currentRadius, this.dim / 2),
            new Coordinate(pageCenter.x + xIntercept, pageCenter.y + yIntercept),
            new Coordinate(pageCenter.x - xIntercept, pageCenter.y - yIntercept)
        ];
        return circleCoordinates.map(coordinate => new Coordinate(
            coordinate.x + this.svgPadding,
            coordinate.y + this.svgPadding
        ));
    }
    setupClickTest() {
        this.currentDataSet = [];
        this.testInProgress = true;
        this.clickCounter = 0;
        this.currentIndexActive = 0;
        this.dir = 1;
        this.currentPerformanceTick = null;
        this.previousTargetIndex = null;
        this.activateCircle(this.currentIndexActive);
    }
    clearTest() {
        this.testInProgress = false;
        this.clickCounter = 0;
        this.currentIndexActive = -1;
        this.activateCircle(this.currentIndexActive);
        this.currentIndexActive = null;
        this.currentPerformanceTick = null;
        this.previousTargetIndex = null;
        this.screen.set('run-complete');
        if (!this.isPracticeRun) {
            this.calculateCurrentAverage();
            this.overallDataSet = this.overallDataSet.concat(this.currentDataSet);
        }
        this.currentDataSet = [];
    }
    calculateCurrentAverage() {
        const hits = this.currentDataSet.filter(item => item.targetHit);
        this.overallAverages.push({
            run: `RUN #${this.currentTestCount}`,
            targetDiameter: this.appService.getCms(this.currentRadius * 2),
            oppositeDistance: mean(hits.filter(item => item.direction !== Direction.Other).map(item => item.distance)),
            otherDistance: mean(hits.filter(item => item.direction === Direction.Other).map(item => item.distance)),
            ...summarizeMovements(this.currentDataSet)
        });
    }
    calculateOverallUserAverage() {
        return summarizeMovements(this.overallDataSet);
    }
    nextStepInTest() {
        if (this.isPracticeRun) {
            this.isPracticeRun = false;
            this.currentTestCount = 1;
        } else {
            this.currentTestCount += 1;
        }
        if (this.currentTestCount <= this.maxTests) {
            this.screen.set('run-intro');
        } else {
            const average = this.calculateOverallUserAverage();
            this.appService.runAverages = this.overallAverages;
            this.appService.userAverage = average;
            this.screen.set('session-complete');
        }
    }
    activateCircle(index) {
        const fitt = this.fittCircles[this.currentIndexActive];
        if (fitt) {
            fitt.transition();
            fitt.attr('fill', 'rgba(0,0,0,0.05)');
        }
        this.fittCircles.forEach((x, i) => {
            if (i === index) {
                x.attr('fill', this.color);
                x.attr('class', 'fitt-circle active');
            } else {
                x.attr('fill', 'rgba(0,0,0,0.05)');
                x.attr('class', 'fitt-circle');
            }
        });
    }
    highlightCurrentCircleAsIncorrect() {
        const fitt = this.fittCircles[this.currentIndexActive];
        if (fitt) {
            fitt.attr('fill', '#e74c3c')
                .transition()
                .attr('fill', this.color);
        }
    }
    processClick(isCorrectClick: boolean, targetIndex: number, now: number, dir: number) {
        const ticks = now - this.currentPerformanceTick;
        const source = this.targetCoordinates[this.previousTargetIndex];
        const target = this.targetCoordinates[targetIndex];
        const dx = Math.abs(target.x - source.x);
        const dy = Math.abs(target.y - source.y);
        const distancePixels = Math.hypot(dx, dy);
        const direction = this.getHitDirection(dx, dy);
        const dt = new Date();
        const item: DataItem = Object.assign({}, this.userInfo, {
            direction,
            sourceIndex: this.previousTargetIndex,
            targetIndex,
            ticks: ticks,
            targetHit: isCorrectClick,
            angle: dir === 1 ? Clock.clockwise : Clock.antiClockwise,
            timestamp: `${dt.toDateString()} ${dt.getHours()}:${dt.getMinutes()}:${dt.getSeconds()}:${dt.getMilliseconds()}`,
            run: `RUN #${this.currentTestCount}`,
            targetDiameter: this.appService.getCms(this.currentRadius * 2),
            distance: this.appService.getCms(distancePixels),
            phase: this.isPracticeRun ? 'practice' : this.sessionType
        });
        this.currentDataSet.push(item);
    }
    getHitDirection(dx: number, dy: number): Direction {
        const tolerance = Math.hypot(dx, dy) * 1e-9;
        if (dx <= tolerance) {
            return Direction.Vertical;
        }
        if (dy <= tolerance) {
            return Direction.Horizontal;
        }
        if (Math.abs(dx - dy) <= tolerance) {
            return Direction.Diagonal;
        }
        return Direction.Other;
    }

    toRadians(angle) {
        return angle * (Math.PI / 180);
    }
}

