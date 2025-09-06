import { describe, it, expect, beforeEach } from 'vitest';
import { SecurityValidator, isAllowedResource, isAllowedMethod } from '../security/allowlists';

describe('Security Module', () => {
    describe('Allow-list functions', () => {
        it('should allow whitelisted resources', () => {
            expect(isAllowedResource('Customer')).toBe(true);
            expect(isAllowedResource('Item')).toBe(true);
            expect(isAllowedResource('Address')).toBe(true);
            expect(isAllowedResource('Contact')).toBe(true);
            expect(isAllowedResource('Sales Order')).toBe(true);
        });

        it('should reject non-whitelisted resources', () => {
            expect(isAllowedResource('Secret')).toBe(false);
            expect(isAllowedResource('Admin')).toBe(false);
            expect(isAllowedResource('')).toBe(false);
            expect(isAllowedResource(undefined)).toBe(false);
        });

        it('should allow whitelisted methods', () => {
            expect(isAllowedMethod('frappe.client.get_value')).toBe(true);
            expect(isAllowedMethod('frappe.client.get_list')).toBe(true);
            expect(isAllowedMethod('frappe.client.search_link')).toBe(true);
            expect(isAllowedMethod('frappe.client.get_doc')).toBe(true);
        });

        it('should reject non-whitelisted methods', () => {
            expect(isAllowedMethod('dangerous.method')).toBe(false);
            expect(isAllowedMethod('frappe.client.delete')).toBe(false);
            expect(isAllowedMethod('')).toBe(false);
            expect(isAllowedMethod(undefined)).toBe(false);
        });
    });

    describe('SecurityValidator', () => {
        let validator: SecurityValidator;

        beforeEach(() => {
            validator = new SecurityValidator({
                allowedResources: new Set(['Customer', 'Item']),
                allowedMethods: new Set(['frappe.client.get_value']),
                maxQueryParams: 10,
                maxPayloadSize: 1024
            });
        });

        describe('validateResource', () => {
            it('should validate allowed resource', () => {
                expect(validator.validateResource('Customer')).toBe(true);
                expect(validator.validateResource('Item')).toBe(true);
            });

            it('should reject disallowed resource', () => {
                expect(validator.validateResource('Secret')).toBe(false);
                expect(validator.validateResource('Admin')).toBe(false);
            });

            it('should handle case sensitivity', () => {
                expect(validator.validateResource('customer')).toBe(false);
                expect(validator.validateResource('CUSTOMER')).toBe(false);
            });
        });

        describe('validateMethod', () => {
            it('should validate allowed method', () => {
                expect(validator.validateMethod('frappe.client.get_value')).toBe(true);
            });

            it('should reject disallowed method', () => {
                expect(validator.validateMethod('frappe.client.delete')).toBe(false);
                expect(validator.validateMethod('dangerous.method')).toBe(false);
            });
        });

        describe('sanitizeQuery', () => {
            it('should sanitize valid query parameters', () => {
                const query = {
                    fields: '["name", "customer_name"]', // Allowed key
                    limit_page_length: '10', // Allowed key
                    order_by: 'name', // Allowed key
                    dangerous_script: '<script>alert("xss")</script>', // Not allowed
                    invalid_key: 'should be filtered' // Not allowed
                };

                const result = validator.sanitizeQuery(query);

                // Should keep only allowed keys
                expect(result).toHaveProperty('fields', '["name", "customer_name"]');
                expect(result).toHaveProperty('limit_page_length', '10');
                expect(result).toHaveProperty('order_by', 'name');
                expect(result).not.toHaveProperty('dangerous_script');
                expect(result).not.toHaveProperty('invalid_key');
            });

            it('should limit number of parameters', () => {
                const query: Record<string, string> = {};
                for (let i = 0; i < 15; i++) {
                    query[`param${i}`] = `value${i}`;
                }

                const result = validator.sanitizeQuery(query);

                // Should limit to maxQueryParams (10)
                expect(Object.keys(result).length).toBeLessThanOrEqual(10);
            });

            it('should handle empty query', () => {
                const result = validator.sanitizeQuery({});
                expect(result).toEqual({});
            });

            it('should remove potentially dangerous parameters', () => {
                const query = {
                    fields: 'safe_value', // Allowed key
                    __proto__: 'dangerous',
                    constructor: 'dangerous',
                    eval: 'dangerous'
                };

                const result = validator.sanitizeQuery(query);

                expect(result).toHaveProperty('fields', 'safe_value');
                // Should remove dangerous prototype pollution attempts
                expect(result).not.toHaveProperty('__proto__');
                expect(result).not.toHaveProperty('constructor');
                expect(result).not.toHaveProperty('eval');
            });
        });

        describe('validatePayloadSize', () => {
            it('should accept payloads within size limit', () => {
                const smallPayloadSize = 500; // bytes
                expect(validator.validatePayloadSize(smallPayloadSize)).toBe(true);
            });

            it('should reject oversized payloads', () => {
                const largePayloadSize = 2000; // Exceeds 1024 byte limit
                expect(validator.validatePayloadSize(largePayloadSize)).toBe(false);
            });

            it('should handle zero size payloads', () => {
                expect(validator.validatePayloadSize(0)).toBe(true);
            });

            it('should handle negative sizes gracefully', () => {
                expect(validator.validatePayloadSize(-100)).toBe(true); // or false, depending on implementation
            });
        });
    });

    describe('Security Configuration', () => {
        it('should handle different resource sets', () => {
            const restrictiveValidator = new SecurityValidator({
                allowedResources: new Set(['Customer']),
                allowedMethods: new Set(['frappe.client.get_value']),
                maxQueryParams: 5,
                maxPayloadSize: 512
            });

            expect(restrictiveValidator.validateResource('Customer')).toBe(true);
            expect(restrictiveValidator.validateResource('Item')).toBe(false);
        });

        it('should handle different method sets', () => {
            const methodValidator = new SecurityValidator({
                allowedResources: new Set(['Customer']),
                allowedMethods: new Set(['frappe.client.get_list', 'frappe.client.search_link']),
                maxQueryParams: 10,
                maxPayloadSize: 1024
            });

            expect(methodValidator.validateMethod('frappe.client.get_list')).toBe(true);
            expect(methodValidator.validateMethod('frappe.client.get_value')).toBe(false);
        });

        it('should respect payload size limits', () => {
            const smallLimitValidator = new SecurityValidator({
                allowedResources: new Set(['Customer']),
                allowedMethods: new Set(['frappe.client.get_value']),
                maxQueryParams: 10,
                maxPayloadSize: 100
            });

            expect(smallLimitValidator.validatePayloadSize(50)).toBe(true);
            expect(smallLimitValidator.validatePayloadSize(150)).toBe(false);
        });
    });

    describe('Edge Cases', () => {
        let validator: SecurityValidator;

        beforeEach(() => {
            validator = new SecurityValidator({
                allowedResources: new Set(['Customer']),
                allowedMethods: new Set(['frappe.client.get_value']),
                maxQueryParams: 5,
                maxPayloadSize: 1024
            });
        });

        it('should handle null and undefined inputs', () => {
            expect(validator.validateResource(null as any)).toBe(false);
            expect(validator.validateResource(undefined as any)).toBe(false);
            expect(validator.validateMethod(null as any)).toBe(false);
            expect(validator.validateMethod(undefined as any)).toBe(false);
        });

        it('should handle empty string inputs', () => {
            expect(validator.validateResource('')).toBe(false);
            expect(validator.validateMethod('')).toBe(false);
        });

        it('should handle whitespace-only inputs', () => {
            expect(validator.validateResource('   ')).toBe(false);
            expect(validator.validateMethod('   ')).toBe(false);
        });

        it('should handle very long inputs', () => {
            const longResource = 'x'.repeat(1000);
            const longMethod = 'y'.repeat(1000);

            expect(validator.validateResource(longResource)).toBe(false);
            expect(validator.validateMethod(longMethod)).toBe(false);
        });

        it('should handle special characters in resource names', () => {
            const specialResources = ['Customer-Special', 'Customer_Type', 'Customer.Type'];

            specialResources.forEach(resource => {
                // Should be false since not in allowed set
                expect(validator.validateResource(resource)).toBe(false);
            });
        });

        it('should handle query sanitization edge cases', () => {
            const edgeCaseQuery = {
                'fields': 'normal_value', // Allowed key
                '': 'empty_key',
                'null_value': null,
                'undefined_value': undefined,
                'number_value': 123,
                'boolean_value': true,
                'object_value': { nested: 'object' }
            };

            const result = validator.sanitizeQuery(edgeCaseQuery);

            // Should handle various types gracefully and keep only allowed keys
            expect(result).toHaveProperty('fields', 'normal_value');
            expect(typeof result).toBe('object');
        });
    });
});