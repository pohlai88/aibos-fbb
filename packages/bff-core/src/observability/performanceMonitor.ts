/**
 * Advanced Performance Monitoring with GC Pressure and Event Loop Lag Tracking
 * Provides comprehensive performance metrics and memory leak detection
 */

import { performance, PerformanceObserver } from "node:perf_hooks";
import { now } from "../utils/monotonicTime.js";
import { intelligentLogger } from "./intelligentLogger.js";

interface PerformanceMetrics {
  eventLoopLag: {
    current: number;
    p95: number;
    p99: number;
    max: number;
    samples: number[];
  };
  memoryUsage: {
    heapUsed: number;
    heapTotal: number;
    external: number;
    rss: number;
    arrayBuffers: number;
  };
  gcMetrics: {
    totalDuration: number;
    count: number;
    frequency: number; // GCs per minute
    pressure: number; // 0-1 scale
    lastGC: number;
  };
  cpuUsage: {
    user: number;
    system: number;
    percent: number;
  };
  tlsMetrics: {
    handshakeCount: number;
    avgHandshakeTime: number;
    connectionReuse: number;
    totalConnections: number;
  };
}

interface MemorySnapshot {
  timestamp: number;
  heapUsed: number;
  heapTotal: number;
  external: number;
  rss: number;
}

interface EventLoopSample {
  timestamp: number;
  lag: number;
}

export class PerformanceMonitor {
  private metrics: PerformanceMetrics = {
    eventLoopLag: {
      current: 0,
      p95: 0,
      p99: 0,
      max: 0,
      samples: [],
    },
    memoryUsage: {
      heapUsed: 0,
      heapTotal: 0,
      external: 0,
      rss: 0,
      arrayBuffers: 0,
    },
    gcMetrics: {
      totalDuration: 0,
      count: 0,
      frequency: 0,
      pressure: 0,
      lastGC: 0,
    },
    cpuUsage: {
      user: 0,
      system: 0,
      percent: 0,
    },
    tlsMetrics: {
      handshakeCount: 0,
      avgHandshakeTime: 0,
      connectionReuse: 0,
      totalConnections: 0,
    },
  };

  private memorySnapshots: MemorySnapshot[] = [];
  private eventLoopSamples: EventLoopSample[] = [];
  private gcObserver?: PerformanceObserver;
  private monitoringTimer?: NodeJS.Timeout;
  private eventLoopTimer?: NodeJS.Timeout;

  private readonly SAMPLE_WINDOW_SIZE = 1000; // Keep last 1000 samples
  private readonly MONITORING_INTERVAL = 5000; // 5 seconds
  private readonly EVENT_LOOP_INTERVAL = 100; // 100ms
  private readonly MEMORY_LEAK_THRESHOLD = 1.5; // 50% growth threshold
  private readonly EVENT_LOOP_LAG_THRESHOLD = 10; // 10ms threshold
  private readonly GC_PRESSURE_THRESHOLD = 0.7; // 70% pressure threshold

  constructor() {
    this.setupGCObserver();
    this.startMonitoring();
  }

  /**
   * Setup Garbage Collection observer
   */
  private setupGCObserver(): void {
    try {
      this.gcObserver = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        for (const entry of entries) {
          if (entry.entryType === 'gc') {
            this.recordGCEvent(entry);
          }
        }
      });

      this.gcObserver.observe({ entryTypes: ['gc'] });
    } catch (error) {
      intelligentLogger.warn("GC observer not available", {
        error: error instanceof Error ? error.message : "Unknown error"
      });
    }
  }

  /**
   * Record a garbage collection event
   */
  private recordGCEvent(entry: any): void {
    const currentTime = now();
    this.metrics.gcMetrics.totalDuration += entry.duration;
    this.metrics.gcMetrics.count++;
    this.metrics.gcMetrics.lastGC = currentTime;

    // Calculate GC frequency (GCs per minute)
    const windowStart = currentTime - 60000; // 1 minute window
    const recentGCs = this.metrics.gcMetrics.count; // Simplified for now
    this.metrics.gcMetrics.frequency = recentGCs;

    // Calculate GC pressure (time spent in GC / total time)
    const totalTime = 60000; // 1 minute window
    this.metrics.gcMetrics.pressure = Math.min(1, totalTime > 0 ? (this.metrics.gcMetrics.totalDuration / totalTime) : 0);

    // Alert on high GC pressure
    if (this.metrics.gcMetrics.pressure > this.GC_PRESSURE_THRESHOLD) {
      intelligentLogger.warn("High GC pressure detected", {
        pressure: Math.round(this.metrics.gcMetrics.pressure * 100),
        gcCount: this.metrics.gcMetrics.count,
        gcFrequency: this.metrics.gcMetrics.frequency,
        totalDuration: Math.round(this.metrics.gcMetrics.totalDuration),
      });
    }
  }

  /**
   * Start performance monitoring
   */
  private startMonitoring(): void {
    // Main monitoring loop
    this.monitoringTimer = setInterval(() => {
      this.collectMetrics();
      this.analyzeMemoryLeaks();
      this.checkEventLoopLag();
    }, this.MONITORING_INTERVAL);

    // Event loop lag monitoring
    this.startEventLoopMonitoring();
  }

  /**
   * Start event loop lag monitoring
   */
  private startEventLoopMonitoring(): void {
    const measureEventLoopLag = () => {
      const start = performance.now();

      setImmediate(() => {
        const lag = performance.now() - start - this.EVENT_LOOP_INTERVAL;
        this.recordEventLoopLag(lag);

        // Schedule next measurement
        this.eventLoopTimer = setTimeout(measureEventLoopLag, this.EVENT_LOOP_INTERVAL);
      });
    };

    measureEventLoopLag();
  }

  /**
   * Record event loop lag measurement
   */
  private recordEventLoopLag(lag: number): void {
    const sample: EventLoopSample = {
      timestamp: now(),
      lag: Math.max(0, lag), // Ensure non-negative
    };

    this.eventLoopSamples.push(sample);

    // Maintain sample window
    if (this.eventLoopSamples.length > this.SAMPLE_WINDOW_SIZE) {
      this.eventLoopSamples.shift();
    }

    // Update current lag
    this.metrics.eventLoopLag.current = lag;

    // Calculate percentiles
    this.updateEventLoopPercentiles();

    // Alert on high lag
    if (lag > this.EVENT_LOOP_LAG_THRESHOLD) {
      intelligentLogger.warn("High event loop lag detected", {
        currentLag: Math.round(lag * 100) / 100,
        threshold: this.EVENT_LOOP_LAG_THRESHOLD,
        p95: this.metrics.eventLoopLag.p95,
        p99: this.metrics.eventLoopLag.p99,
      });
    }
  }

  /**
   * Update event loop lag percentiles
   */
  private updateEventLoopPercentiles(): void {
    if (this.eventLoopSamples.length === 0) return;

    const lags = this.eventLoopSamples.map(s => s.lag).sort((a, b) => a - b);

    this.metrics.eventLoopLag.p95 = this.calculatePercentile(lags, 0.95);
    this.metrics.eventLoopLag.p99 = this.calculatePercentile(lags, 0.99);
    this.metrics.eventLoopLag.max = Math.max(...lags);
    this.metrics.eventLoopLag.samples = lags;
  }

  /**
   * Calculate percentile from sorted array
   */
  private calculatePercentile(sortedArray: number[], percentile: number): number {
    if (sortedArray.length === 0) return 0;

    const index = Math.ceil(sortedArray.length * percentile) - 1;
    const clamped = Math.min(sortedArray.length - 1, Math.max(0, index));
    return sortedArray[clamped] ?? 0;
  }

  /**
   * Collect comprehensive performance metrics
   */
  private collectMetrics(): void {
    // Memory usage
    const memUsage = process.memoryUsage();
    this.metrics.memoryUsage = {
      heapUsed: memUsage.heapUsed || 0,
      heapTotal: memUsage.heapTotal || 0,
      external: memUsage.external || 0,
      rss: memUsage.rss || 0,
      arrayBuffers: memUsage.arrayBuffers || 0,
    };

    // CPU usage
    const cpuUsage = process.cpuUsage();
    const totalUsage = (cpuUsage.user || 0) + (cpuUsage.system || 0);
    const elapsedTime = Math.max(1, this.MONITORING_INTERVAL * 1000); // microseconds

    this.metrics.cpuUsage = {
      user: cpuUsage.user || 0,
      system: cpuUsage.system || 0,
      percent: Math.min(100, Math.max(0, (totalUsage / elapsedTime) * 100)),
    };

    // Store memory snapshot
    this.storeMemorySnapshot();
  }

  /**
   * Store memory snapshot for leak detection
   */
  private storeMemorySnapshot(): void {
    const snapshot: MemorySnapshot = {
      timestamp: now(),
      heapUsed: this.metrics.memoryUsage.heapUsed,
      heapTotal: this.metrics.memoryUsage.heapTotal,
      external: this.metrics.memoryUsage.external,
      rss: this.metrics.memoryUsage.rss,
    };

    this.memorySnapshots.push(snapshot);

    // Keep only last hour of snapshots (720 samples at 5s intervals)
    if (this.memorySnapshots.length > 720) {
      this.memorySnapshots.shift();
    }
  }

  /**
   * Analyze memory usage for potential leaks
   */
  private analyzeMemoryLeaks(): void {
    if (this.memorySnapshots.length < 10) return; // Need at least 10 samples

    const recent = this.memorySnapshots.slice(-10); // Last 10 samples (50 seconds)
    const baseline = this.memorySnapshots.slice(0, 10); // First 10 samples

    const recentAvg = recent.reduce((sum, s) => sum + s.heapUsed, 0) / recent.length;
    const baselineAvg = baseline.reduce((sum, s) => sum + s.heapUsed, 0) / baseline.length;

    const growthRatio = recentAvg / baselineAvg;

    if (growthRatio > this.MEMORY_LEAK_THRESHOLD) {
      intelligentLogger.warn("Potential memory leak detected", {
        growthRatio: Math.round(growthRatio * 100) / 100,
        threshold: this.MEMORY_LEAK_THRESHOLD,
        baselineHeap: Math.round(baselineAvg / 1024 / 1024), // MB
        currentHeap: Math.round(recentAvg / 1024 / 1024), // MB
        samplesAnalyzed: this.memorySnapshots.length,
      });
    }
  }

  /**
   * Check event loop lag and alert if necessary
   */
  private checkEventLoopLag(): void {
    const p95Lag = this.metrics.eventLoopLag.p95;

    if (p95Lag > this.EVENT_LOOP_LAG_THRESHOLD) {
      intelligentLogger.error("Event loop lag threshold exceeded", {
        p95Lag: Math.round(p95Lag * 100) / 100,
        threshold: this.EVENT_LOOP_LAG_THRESHOLD,
        maxLag: this.metrics.eventLoopLag.max,
        sampleCount: this.eventLoopSamples.length,
      });
    }
  }

  /**
   * Record TLS handshake metrics
   */
  recordTLSHandshake(duration: number, reused: boolean): void {
    this.metrics.tlsMetrics.totalConnections++;

    if (reused) {
      this.metrics.tlsMetrics.connectionReuse++;
    } else {
      this.metrics.tlsMetrics.handshakeCount++;

      // Update average handshake time
      const currentAvg = this.metrics.tlsMetrics.avgHandshakeTime;
      const count = this.metrics.tlsMetrics.handshakeCount;
      this.metrics.tlsMetrics.avgHandshakeTime =
        (currentAvg * (count - 1) + duration) / count;
    }
  }

  /**
   * Get current performance metrics
   */
  getMetrics(): PerformanceMetrics {
    return JSON.parse(JSON.stringify(this.metrics)); // Deep copy
  }

  /**
   * Get memory usage trend
   */
  getMemoryTrend(minutes: number = 5): {
    timestamps: number[];
    heapUsed: number[];
    heapTotal: number[];
    rss: number[];
    trend: "increasing" | "decreasing" | "stable";
  } {
    const cutoff = now() - (minutes * 60 * 1000);
    const recentSnapshots = this.memorySnapshots.filter(s => s.timestamp > cutoff);

    if (recentSnapshots.length < 2) {
      return {
        timestamps: [],
        heapUsed: [],
        heapTotal: [],
        rss: [],
        trend: "stable",
      };
    }

    const timestamps = recentSnapshots.map(s => s.timestamp);
    const heapUsed = recentSnapshots.map(s => s.heapUsed);
    const heapTotal = recentSnapshots.map(s => s.heapTotal);
    const rss = recentSnapshots.map(s => s.rss);

    // Calculate trend
    const firstHeap = heapUsed[0] ?? 0;
    const lastHeap = heapUsed[heapUsed.length - 1] ?? 0;
    const base = firstHeap === 0 ? 1 : firstHeap;
    const changePercent = ((lastHeap - firstHeap) / base) * 100;

    let trend: "increasing" | "decreasing" | "stable" = "stable";
    if (changePercent > 10) trend = "increasing";
    else if (changePercent < -10) trend = "decreasing";

    return {
      timestamps,
      heapUsed,
      heapTotal,
      rss,
      trend,
    };
  }

  /**
   * Get performance health score (0-100)
   */
  getHealthScore(): {
    overall: number;
    breakdown: {
      eventLoop: number;
      memory: number;
      gc: number;
      cpu: number;
    };
  } {
    // Event loop score (100 = no lag, 0 = high lag)
    const eventLoopScore = Math.max(0, 100 - (this.metrics.eventLoopLag.p95 / this.EVENT_LOOP_LAG_THRESHOLD) * 100);

    // Memory score (based on heap utilization)
    const heapUtilization = this.metrics.memoryUsage.heapUsed / this.metrics.memoryUsage.heapTotal;
    const memoryScore = Math.max(0, 100 - (heapUtilization * 100));

    // GC score (100 = low pressure, 0 = high pressure)
    const gcScore = Math.max(0, 100 - (this.metrics.gcMetrics.pressure / this.GC_PRESSURE_THRESHOLD) * 100);

    // CPU score (100 = low usage, 0 = high usage)
    const cpuScore = Math.max(0, 100 - this.metrics.cpuUsage.percent);

    const breakdown = {
      eventLoop: Math.round(eventLoopScore),
      memory: Math.round(memoryScore),
      gc: Math.round(gcScore),
      cpu: Math.round(cpuScore),
    };

    const overall = Math.round((eventLoopScore + memoryScore + gcScore + cpuScore) / 4);

    return { overall, breakdown };
  }

  /**
   * Clean up monitoring resources
   */
  destroy(): void {
    if (this.monitoringTimer) {
      clearInterval(this.monitoringTimer);
    }

    if (this.eventLoopTimer) {
      clearTimeout(this.eventLoopTimer);
    }

    if (this.gcObserver) {
      this.gcObserver.disconnect();
    }

    this.memorySnapshots = [];
    this.eventLoopSamples = [];
  }
}

// Export singleton instance
export const performanceMonitor = new PerformanceMonitor();
