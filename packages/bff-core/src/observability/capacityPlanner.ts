/**
 * Intelligent Capacity Management with Predictive Planning and Auto-scaling
 * Provides historical trend analysis, forecasting, and cost optimization
 */

import { now } from "../utils/monotonicTime.js";
import { intelligentLogger } from "./intelligentLogger.js";
import { performanceMonitor } from "./performanceMonitor.js";

interface CapacityDataPoint {
    timestamp: number;
    requestsPerSecond: number;
    cpuUtilization: number;
    memoryUtilization: number;
    responseTime: number;
    errorRate: number;
}

interface CapacityTrend {
    metric: string;
    trend: "increasing" | "decreasing" | "stable" | "seasonal";
    slope: number; // rate of change per hour
    confidence: number; // 0-1 scale
    seasonalPattern?: SeasonalPattern;
}

interface SeasonalPattern {
    type: "daily" | "weekly" | "monthly";
    peakHours: number[];
    lowHours: number[];
    multiplier: number; // peak vs baseline multiplier
}

interface ScalingRecommendation {
    action: "scale_up" | "scale_down" | "maintain";
    confidence: number;
    reason: string;
    targetInstances: number;
    estimatedCostImpact: number;
    timeframe: "immediate" | "1hour" | "4hours" | "24hours";
}

interface ResourceForecast {
    metric: string;
    currentValue: number;
    forecasts: Array<{
        timestamp: number;
        predictedValue: number;
        confidence: number;
    }>;
    recommendations: string[];
}

export class CapacityPlanner {
    private dataPoints: CapacityDataPoint[] = [];
    private trends: Map<string, CapacityTrend> = new Map();
    private baselineMetrics: CapacityDataPoint | null = null;

    private readonly MAX_DATA_POINTS = 10080; // 7 days at 1-minute intervals
    private readonly COLLECTION_INTERVAL = 60000; // 1 minute
    private readonly TREND_ANALYSIS_WINDOW = 1440; // 24 hours of data points
    private readonly SCALING_THRESHOLDS = {
        cpu: { scaleUp: 70, scaleDown: 30 },
        memory: { scaleUp: 80, scaleDown: 40 },
        responseTime: { scaleUp: 500, scaleDown: 200 }, // milliseconds
        errorRate: { scaleUp: 1, scaleDown: 0.1 }, // percentage
    };

    private collectionTimer?: NodeJS.Timeout;

    constructor() {
        this.startDataCollection();
    }

    /**
     * Start automatic data collection
     */
    private startDataCollection(): void {
        this.collectionTimer = setInterval(() => {
            this.collectCapacityData();
            this.analyzeTrends();
        }, this.COLLECTION_INTERVAL);

        // Collect initial baseline
        this.collectCapacityData();
    }

    /**
     * Collect current capacity data point
     */
    private collectCapacityData(): void {
        const perfMetrics = performanceMonitor.getMetrics();

        const dataPoint: CapacityDataPoint = {
            timestamp: now(),
            requestsPerSecond: this.estimateCurrentRPS(),
            cpuUtilization: perfMetrics.cpuUsage.percent,
            memoryUtilization: (perfMetrics.memoryUsage.heapUsed / perfMetrics.memoryUsage.heapTotal) * 100,
            responseTime: perfMetrics.eventLoopLag.p95, // Use event loop lag as proxy
            errorRate: 0, // Would be calculated from actual error metrics
        };

        this.dataPoints.push(dataPoint);

        // Maintain data point window
        if (this.dataPoints.length > this.MAX_DATA_POINTS) {
            this.dataPoints.shift();
        }

        // Set baseline if not established
        if (!this.baselineMetrics && this.dataPoints.length >= 60) {
            // Use average of first hour as baseline
            this.establishBaseline();
        }

        intelligentLogger.debug("Capacity data collected", {
            rps: Math.round(dataPoint.requestsPerSecond),
            cpu: Math.round(dataPoint.cpuUtilization),
            memory: Math.round(dataPoint.memoryUtilization),
            responseTime: Math.round(dataPoint.responseTime),
        });
    }

    /**
     * Estimate current requests per second
     */
    private estimateCurrentRPS(): number {
        // This would integrate with actual request metrics
        // For now, use a simple estimation based on recent activity
        const recentWindow = this.dataPoints.slice(-5); // Last 5 minutes
        if (recentWindow.length === 0) return 0;

        return recentWindow.reduce((sum, dp) => sum + dp.requestsPerSecond, 0) / recentWindow.length;
    }

    /**
     * Establish performance baseline from historical data
     */
    private establishBaseline(): void {
        const baselineWindow = this.dataPoints.slice(0, 60); // First hour

        this.baselineMetrics = {
            timestamp: (baselineWindow[0]?.timestamp ?? now()),
            requestsPerSecond: this.calculateAverage(baselineWindow, 'requestsPerSecond'),
            cpuUtilization: this.calculateAverage(baselineWindow, 'cpuUtilization'),
            memoryUtilization: this.calculateAverage(baselineWindow, 'memoryUtilization'),
            responseTime: this.calculateAverage(baselineWindow, 'responseTime'),
            errorRate: this.calculateAverage(baselineWindow, 'errorRate'),
        };

        intelligentLogger.info("Performance baseline established", {
            baselineRPS: Math.round(this.baselineMetrics.requestsPerSecond),
            baselineCPU: Math.round(this.baselineMetrics.cpuUtilization),
            baselineMemory: Math.round(this.baselineMetrics.memoryUtilization),
            baselineResponseTime: Math.round(this.baselineMetrics.responseTime),
        });
    }

    /**
     * Calculate average value for a metric across data points
     */
    private calculateAverage(dataPoints: CapacityDataPoint[], metric: keyof CapacityDataPoint): number {
        if (dataPoints.length === 0) return 0;

        const values = dataPoints.map(dp => (dp[metric] as number) || 0);
        return values.reduce((sum, val) => sum + val, 0) / values.length;
    }

    /**
     * Analyze trends in capacity metrics
     */
    private analyzeTrends(): void {
        if (this.dataPoints.length < this.TREND_ANALYSIS_WINDOW) return;

        const recentData = this.dataPoints.slice(-this.TREND_ANALYSIS_WINDOW);
        const metrics: (keyof CapacityDataPoint)[] = [
            'requestsPerSecond', 'cpuUtilization', 'memoryUtilization', 'responseTime', 'errorRate'
        ];

        for (const metric of metrics) {
            const trend = this.calculateTrend(recentData, metric);
            this.trends.set(metric, trend);
        }
    }

    /**
     * Calculate trend for a specific metric
     */
    private calculateTrend(dataPoints: CapacityDataPoint[], metric: keyof CapacityDataPoint): CapacityTrend {
        const values = dataPoints.map((dp, index) => ({ x: index, y: dp[metric] as number }));

        // Simple linear regression
        const n = values.length;
        const sumX = values.reduce((sum, point) => sum + point.x, 0);
        const sumY = values.reduce((sum, point) => sum + point.y, 0);
        const sumXY = values.reduce((sum, point) => sum + point.x * point.y, 0);
        const sumX2 = values.reduce((sum, point) => sum + point.x * point.x, 0);

        const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);
        const intercept = (sumY - slope * sumX) / n;

        // Calculate R-squared for confidence
        const yMean = sumY / n;
        const totalSumSquares = values.reduce((sum, point) => sum + Math.pow(point.y - yMean, 2), 0);
        const residualSumSquares = values.reduce((sum, point) => {
            const predicted = slope * point.x + intercept;
            return sum + Math.pow(point.y - predicted, 2);
        }, 0);

        const rSquared = 1 - (residualSumSquares / totalSumSquares);
        const confidence = Math.max(0, Math.min(1, rSquared));

        // Determine trend direction
        let trendDirection: "increasing" | "decreasing" | "stable" | "seasonal";
        const slopeThreshold = 0.01; // Adjust based on metric scale

        if (Math.abs(slope) < slopeThreshold) {
            trendDirection = "stable";
        } else if (slope > 0) {
            trendDirection = "increasing";
        } else {
            trendDirection = "decreasing";
        }

        // Check for seasonal patterns
        const seasonalPattern = this.detectSeasonalPattern(dataPoints, metric);
        if (seasonalPattern) {
            trendDirection = "seasonal";
        }

        return {
            metric,
            trend: trendDirection,
            slope: slope * 60, // Convert to per-hour rate
            confidence,
            seasonalPattern,
        };
    }

    /**
     * Detect seasonal patterns in metrics
     */
    private detectSeasonalPattern(dataPoints: CapacityDataPoint[], metric: keyof CapacityDataPoint): SeasonalPattern | undefined {
        // Simple daily pattern detection
        if (dataPoints.length < 1440) return undefined; // Need at least 24 hours

        const hourlyAverages = new Array(24).fill(0);
        const hourlyCounts = new Array(24).fill(0);

        for (const point of dataPoints) {
            const hour = new Date(point.timestamp).getHours();
            hourlyAverages[hour] += point[metric] as number;
            hourlyCounts[hour]++;
        }

        // Calculate averages
        for (let i = 0; i < 24; i++) {
            if (hourlyCounts[i] > 0) {
                hourlyAverages[i] /= hourlyCounts[i];
            }
        }

        // Find peak and low hours
        const maxValue = Math.max(...hourlyAverages);
        const minValue = Math.min(...hourlyAverages);
        const multiplier = maxValue / minValue;

        // Only consider it seasonal if there's significant variation
        if (multiplier < 1.5) return undefined;

        const peakHours = hourlyAverages
            .map((avg, hour) => ({ hour, avg }))
            .filter(({ avg }) => avg > maxValue * 0.8)
            .map(({ hour }) => hour);

        const lowHours = hourlyAverages
            .map((avg, hour) => ({ hour, avg }))
            .filter(({ avg }) => avg < minValue * 1.2)
            .map(({ hour }) => hour);

        return {
            type: "daily",
            peakHours,
            lowHours,
            multiplier,
        };
    }

    /**
     * Generate scaling recommendations
     */
    generateScalingRecommendations(): ScalingRecommendation[] {
        if (!this.baselineMetrics || this.dataPoints.length < 60) {
            return [{
                action: "maintain",
                confidence: 0,
                reason: "Insufficient data for recommendations",
                targetInstances: 1,
                estimatedCostImpact: 0,
                timeframe: "immediate",
            }];
        }

        const recommendations: ScalingRecommendation[] = [];
        let currentMetrics: CapacityDataPoint | null = null;
        if (this.dataPoints.length > 0) {
            const lastPoint = this.dataPoints[this.dataPoints.length - 1];
            if (lastPoint) {
                currentMetrics = lastPoint;
            }
        }
        if (currentMetrics === null) {
            return [{
                action: "maintain",
                confidence: 0,
                reason: "Insufficient recent metrics",
                targetInstances: 1,
                estimatedCostImpact: 0,
                timeframe: "immediate",
            }];
        }

        // CPU-based recommendations
        if (currentMetrics.cpuUtilization > this.SCALING_THRESHOLDS.cpu.scaleUp) {
            recommendations.push({
                action: "scale_up",
                confidence: 0.9,
                reason: `CPU utilization ${Math.round(currentMetrics.cpuUtilization)}% exceeds threshold ${this.SCALING_THRESHOLDS.cpu.scaleUp}%`,
                targetInstances: 2,
                estimatedCostImpact: 100, // Percentage increase
                timeframe: "immediate",
            });
        } else if (currentMetrics.cpuUtilization < this.SCALING_THRESHOLDS.cpu.scaleDown) {
            recommendations.push({
                action: "scale_down",
                confidence: 0.7,
                reason: `CPU utilization ${Math.round(currentMetrics.cpuUtilization)}% below threshold ${this.SCALING_THRESHOLDS.cpu.scaleDown}%`,
                targetInstances: 1,
                estimatedCostImpact: -50, // 50% cost reduction
                timeframe: "4hours",
            });
        }

        // Memory-based recommendations
        if (currentMetrics.memoryUtilization > this.SCALING_THRESHOLDS.memory.scaleUp) {
            recommendations.push({
                action: "scale_up",
                confidence: 0.95,
                reason: `Memory utilization ${Math.round(currentMetrics.memoryUtilization)}% exceeds threshold ${this.SCALING_THRESHOLDS.memory.scaleUp}%`,
                targetInstances: 2,
                estimatedCostImpact: 100,
                timeframe: "immediate",
            });
        }

        // Response time-based recommendations
        if (currentMetrics.responseTime > this.SCALING_THRESHOLDS.responseTime.scaleUp) {
            recommendations.push({
                action: "scale_up",
                confidence: 0.8,
                reason: `Response time ${Math.round(currentMetrics.responseTime)}ms exceeds threshold ${this.SCALING_THRESHOLDS.responseTime.scaleUp}ms`,
                targetInstances: 2,
                estimatedCostImpact: 100,
                timeframe: "1hour",
            });
        }

        // If no scaling needed
        if (recommendations.length === 0) {
            recommendations.push({
                action: "maintain",
                confidence: 0.9,
                reason: "All metrics within acceptable thresholds",
                targetInstances: 1,
                estimatedCostImpact: 0,
                timeframe: "immediate",
            });
        }

        return recommendations;
    }

    /**
     * Generate resource utilization forecast
     */
    generateForecast(hours: number = 24): ResourceForecast[] {
        const forecasts: ResourceForecast[] = [];
        const metrics: (keyof CapacityDataPoint)[] = [
            'cpuUtilization', 'memoryUtilization', 'responseTime', 'requestsPerSecond'
        ];

        for (const metric of metrics) {
            const trend = this.trends.get(metric);
            if (!trend) continue;

            const lastPoint = this.dataPoints[this.dataPoints.length - 1] ?? null;
            const currentValue = lastPoint ? ((lastPoint[metric] as number) || 0) : 0;

            const forecastPoints: Array<{
                timestamp: number;
                predictedValue: number;
                confidence: number;
            }> = [];

            // Generate hourly forecasts
            for (let hour = 1; hour <= hours; hour++) {
                const futureTimestamp = now() + (hour * 3600000); // hours in milliseconds
                let predictedValue = currentValue + (trend.slope * hour);

                // Apply seasonal adjustments if detected
                if (trend.seasonalPattern) {
                    const futureHour = new Date(futureTimestamp).getHours();
                    const isePeakHour = trend.seasonalPattern.peakHours.includes(futureHour);
                    const isLowHour = trend.seasonalPattern.lowHours.includes(futureHour);

                    if (isePeakHour) {
                        predictedValue *= trend.seasonalPattern.multiplier;
                    } else if (isLowHour) {
                        predictedValue /= trend.seasonalPattern.multiplier;
                    }
                }

                // Ensure reasonable bounds
                predictedValue = Math.max(0, predictedValue);
                if (metric === 'cpuUtilization' || metric === 'memoryUtilization') {
                    predictedValue = Math.min(100, predictedValue);
                }

                // Confidence decreases over time
                const confidence = Math.max(0.1, trend.confidence * Math.pow(0.9, hour));

                forecastPoints.push({
                    timestamp: futureTimestamp,
                    predictedValue,
                    confidence,
                });
            }

            // Generate recommendations based on forecast
            const recommendations = this.generateForecastRecommendations(metric, forecastPoints);

            forecasts.push({
                metric,
                currentValue,
                forecasts: forecastPoints,
                recommendations,
            });
        }

        return forecasts;
    }

    /**
     * Generate recommendations based on forecast
     */
    private generateForecastRecommendations(metric: string, forecasts: Array<{ predictedValue: number; confidence: number }>): string[] {
        const recommendations: string[] = [];

        // Check for concerning trends
        const highConfidenceForecasts = forecasts.filter(f => f.confidence > 0.7);

        if (metric === 'cpuUtilization') {
            const highCPUForecasts = highConfidenceForecasts.filter(f => f.predictedValue > 80);
            if (highCPUForecasts.length > 0) {
                recommendations.push(`CPU utilization expected to exceed 80% in ${highCPUForecasts.length} hours - consider scaling up`);
            }
        }

        if (metric === 'memoryUtilization') {
            const highMemoryForecasts = highConfidenceForecasts.filter(f => f.predictedValue > 85);
            if (highMemoryForecasts.length > 0) {
                recommendations.push(`Memory utilization expected to exceed 85% in ${highMemoryForecasts.length} hours - consider scaling up or optimizing memory usage`);
            }
        }

        if (metric === 'responseTime') {
            const slowResponseForecasts = highConfidenceForecasts.filter(f => f.predictedValue > 1000);
            if (slowResponseForecasts.length > 0) {
                recommendations.push(`Response times expected to exceed 1000ms in ${slowResponseForecasts.length} hours - consider performance optimization`);
            }
        }

        return recommendations;
    }

    /**
     * Get capacity planning report
     */
    getCapacityReport(): {
        summary: {
            dataPointsCollected: number;
            baselineEstablished: boolean;
            trendsDetected: number;
            lastUpdate: number;
        };
        currentMetrics: CapacityDataPoint | null;
        trends: CapacityTrend[];
        scalingRecommendations: ScalingRecommendation[];
        forecasts: ResourceForecast[];
    } {
        let currentMetrics: CapacityDataPoint | null = null;
        if (this.dataPoints.length > 0) {
            const lastPoint = this.dataPoints[this.dataPoints.length - 1];
            if (lastPoint) {
                currentMetrics = lastPoint;
            }
        }

        return {
            summary: {
                dataPointsCollected: this.dataPoints.length,
                baselineEstablished: this.baselineMetrics !== null,
                trendsDetected: this.trends.size,
                lastUpdate: currentMetrics?.timestamp || 0,
            },
            currentMetrics,
            trends: Array.from(this.trends.values()),
            scalingRecommendations: this.generateScalingRecommendations(),
            forecasts: this.generateForecast(24),
        };
    }

    /**
     * Get cost optimization recommendations
     */
    getCostOptimizationRecommendations(): Array<{
        recommendation: string;
        estimatedSavings: number;
        confidence: number;
        implementation: string;
    }> {
        const recommendations = [];

        if (!this.baselineMetrics || this.dataPoints.length < 1440) {
            return [{
                recommendation: "Collect more data before providing cost optimization recommendations",
                estimatedSavings: 0,
                confidence: 0,
                implementation: "Continue monitoring for at least 24 hours",
            }];
        }

        const recentMetrics = this.dataPoints.slice(-60); // Last hour
        const avgCPU = this.calculateAverage(recentMetrics, 'cpuUtilization');
        const avgMemory = this.calculateAverage(recentMetrics, 'memoryUtilization');

        // Low utilization recommendations
        if (avgCPU < 20 && avgMemory < 40) {
            recommendations.push({
                recommendation: "Consider downsizing instance type or reducing replica count",
                estimatedSavings: 30, // 30% cost savings
                confidence: 0.8,
                implementation: "Gradually reduce resources during low-traffic periods",
            });
        }

        // Seasonal optimization
        const cpuTrend = this.trends.get('cpuUtilization');
        if (cpuTrend?.seasonalPattern) {
            recommendations.push({
                recommendation: "Implement scheduled auto-scaling based on daily patterns",
                estimatedSavings: 25,
                confidence: 0.9,
                implementation: "Scale down during low hours: " + cpuTrend.seasonalPattern.lowHours.join(", "),
            });
        }

        return recommendations;
    }

    /**
     * Clean up resources
     */
    destroy(): void {
        if (this.collectionTimer) {
            clearInterval(this.collectionTimer);
        }

        this.dataPoints = [];
        this.trends.clear();
        this.baselineMetrics = null;
    }
}

// Export singleton instance
export const capacityPlanner = new CapacityPlanner();
