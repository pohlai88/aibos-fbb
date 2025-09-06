import { z } from 'zod';

/**
 * Contract for ERP method calls
 * Supports ERPNext API method execution
 */
export const MethodCallSchema = z.object({
  name: z.string().min(1).describe('ERP method name (e.g., frappe.client.get_count)'),
  payload: z.record(z.any()).default({}).describe('Method arguments as key-value pairs'),
});

export type MethodCall = z.infer<typeof MethodCallSchema>;

/**
 * Method response envelope
 */
export const MethodResponseSchema = z.object({
  message: z.unknown().optional(),
  data: z.unknown().optional(),
  exc: z.string().optional(),
  exc_type: z.string().optional(),
  _server_messages: z.string().optional(),
});

export type MethodResponse = z.infer<typeof MethodResponseSchema>;
