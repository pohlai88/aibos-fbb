/**
 * Business Rules Engine
 * Configurable, composable rules for data processing
 */

type Row = Record<string, any>;
type RuleFn = (rows: Row[]) => Row[] | Promise<Row[]>;

/**
 * Registry of available business rules
 */
const ruleRegistry: Record<string, RuleFn> = {
    /**
     * Deduplicate rows by email field
     */
    "dedupe:email": (rows) => {
        const seen = new Set<string>();
        return rows.filter(row => {
            const email = String(row['email'] ?? "").toLowerCase();
            if (!email) return true; // Keep rows without email

            if (seen.has(email)) return false;
            seen.add(email);
            return true;
        });
    },

    /**
     * Deduplicate rows by phone field
     */
    "dedupe:phone": (rows) => {
        const seen = new Set<string>();
        return rows.filter(row => {
            const phone = String(row['phone'] ?? "").replace(/\D/g, "");
            if (!phone) return true; // Keep rows without phone

            if (seen.has(phone)) return false;
            seen.add(phone);
            return true;
        });
    },

    /**
     * Calculate lead score based on deals count and activity
     */
    "score:lead": (rows) => rows.map(row => ({
        ...row,
        lead_score: (row['deals_count'] ?? 0) * 10 +
            (row['last_activity_days'] ? Math.max(0, 30 - row['last_activity_days']) : 0)
    })),

    /**
     * Normalize phone numbers by removing non-digits
     */
    "map:normalizePhone": (rows) => rows.map(row => ({
        ...row,
        phone: row['phone'] ? row['phone'].replace(/\D/g, "") : row['phone']
    })),

    /**
     * Normalize email addresses to lowercase
     */
    "map:normalizeEmail": (rows) => rows.map(row => ({
        ...row,
        email: row['email'] ? String(row['email']).toLowerCase().trim() : row['email']
    })),

    /**
     * Filter out rows with invalid email addresses
     */
    "filter:validEmail": (rows) => {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        return rows.filter(row => !row['email'] || emailRegex.test(String(row['email'])));
    },

    /**
     * Filter out rows older than specified days
     */
    "filter:recentActivity": (rows) => rows.filter(row => {
        if (!row['last_activity_days']) return true;
        return Number(row['last_activity_days']) <= 90; // Default 90 days
    }),

    /**
     * Enrich rows with computed full name
     */
    "enrich:fullName": (rows) => rows.map(row => ({
        ...row,
        full_name: (row['first_name'] && row['last_name'])
            ? `${row['first_name']} ${row['last_name']}`.trim()
            : row['full_name']
    })),

    /**
     * Sort rows by lead score (highest first)
     */
    "sort:leadScore": (rows) => [...rows].sort((a, b) =>
        (b['lead_score'] ?? 0) - (a['lead_score'] ?? 0)
    ),

    /**
     * Sort rows by last activity (most recent first)
     */
    "sort:recentActivity": (rows) => [...rows].sort((a, b) =>
        (a['last_activity_days'] ?? Infinity) - (b['last_activity_days'] ?? Infinity)
    ),

    /**
     * Limit number of rows returned
     */
    "limit:100": (rows) => rows.slice(0, 100),
    "limit:50": (rows) => rows.slice(0, 50),
    "limit:25": (rows) => rows.slice(0, 25),
};

/**
 * Apply a sequence of business rules to the data
 */
export async function applyRules(rows: Row[], ruleIds: string[]): Promise<Row[]> {
    let processedRows = rows;

    for (const ruleId of ruleIds) {
        const ruleFn = ruleRegistry[ruleId];
        if (!ruleFn) {
            console.warn(`Unknown business rule: ${ruleId}`);
            continue;
        }

        try {
            processedRows = await ruleFn(processedRows);
        } catch (error) {
            console.error(`Error applying rule ${ruleId}:`, error);
            // Continue with original data if rule fails
        }
    }

    return processedRows;
}

/**
 * Get list of available rule IDs
 */
export function getAvailableRules(): string[] {
    return Object.keys(ruleRegistry);
}

/**
 * Register a new business rule
 */
export function registerRule(id: string, ruleFn: RuleFn): void {
    if (ruleRegistry[id]) {
        console.warn(`Overwriting existing rule: ${id}`);
    }
    ruleRegistry[id] = ruleFn;
}

/**
 * Check if a rule exists
 */
export function hasRule(id: string): boolean {
    return id in ruleRegistry;
}

/**
 * Validate a list of rule IDs
 */
export function validateRules(ruleIds: string[]): { valid: string[]; invalid: string[] } {
    const valid: string[] = [];
    const invalid: string[] = [];

    for (const ruleId of ruleIds) {
        if (hasRule(ruleId)) {
            valid.push(ruleId);
        } else {
            invalid.push(ruleId);
        }
    }

    return { valid, invalid };
}

/**
 * Create a pipeline of rules that can be executed together
 */
export class RulePipeline {
    constructor(private ruleIds: string[]) { }

    async execute(rows: Row[]): Promise<Row[]> {
        return applyRules(rows, this.ruleIds);
    }

    addRule(ruleId: string): RulePipeline {
        return new RulePipeline([...this.ruleIds, ruleId]);
    }

    getRules(): string[] {
        return [...this.ruleIds];
    }
}

/**
 * Common rule pipelines for different use cases
 */
export const CommonPipelines = {
    /**
     * Standard contact cleaning pipeline
     */
    cleanContacts: new RulePipeline([
        "map:normalizeEmail",
        "map:normalizePhone",
        "filter:validEmail",
        "dedupe:email",
        "enrich:fullName"
    ]),

    /**
     * Lead scoring and prioritization pipeline
     */
    scoreLeads: new RulePipeline([
        "map:normalizeEmail",
        "filter:validEmail",
        "score:lead",
        "sort:leadScore",
        "limit:100"
    ]),

    /**
     * Recent activity focus pipeline
     */
    recentActivity: new RulePipeline([
        "filter:recentActivity",
        "sort:recentActivity",
        "limit:50"
    ])
};
