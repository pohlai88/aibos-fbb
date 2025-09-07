/**
 * Authentication Framework Tests
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MemoryTokenProvider, OAuth2Utils } from '../auth.js';
import type { TokenBundle } from '../auth.js';

describe('MemoryTokenProvider', () => {
    let provider: MemoryTokenProvider;

    beforeEach(() => {
        provider = new MemoryTokenProvider();
    });

    describe('token storage', () => {
        it('should store and retrieve tokens', async () => {
            const token: TokenBundle = {
                accessToken: 'test-token',
                refreshToken: 'refresh-token',
                expiresAt: Date.now() + 3600000, // 1 hour
                tokenType: 'Bearer',
            };

            await provider.set('tenant1', 'hubspot', token);
            const retrieved = await provider.get('tenant1', 'hubspot');

            expect(retrieved).toEqual(token);
        });

        it('should return null for non-existent tokens', async () => {
            const retrieved = await provider.get('tenant1', 'unknown');
            expect(retrieved).toBeNull();
        });

        it('should delete expired tokens', async () => {
            const expiredToken: TokenBundle = {
                accessToken: 'expired-token',
                expiresAt: Date.now() - 1000, // Expired 1 second ago
            };

            await provider.set('tenant1', 'hubspot', expiredToken);
            const retrieved = await provider.get('tenant1', 'hubspot');

            expect(retrieved).toBeNull();
        });
    });

    describe('token deletion', () => {
        it('should delete tokens', async () => {
            const token: TokenBundle = {
                accessToken: 'test-token',
            };

            await provider.set('tenant1', 'hubspot', token);
            await provider.delete('tenant1', 'hubspot');

            const retrieved = await provider.get('tenant1', 'hubspot');
            expect(retrieved).toBeNull();
        });
    });

    describe('getAllTokens', () => {
        it('should return redacted tokens', async () => {
            const token: TokenBundle = {
                accessToken: 'secret-token',
                refreshToken: 'secret-refresh',
            };

            await provider.set('tenant1', 'hubspot', token);
            const allTokens = provider.getAllTokens();

            expect(allTokens['tenant1:hubspot']).toEqual({
                accessToken: '[REDACTED]',
                refreshToken: '[REDACTED]',
            });
        });
    });
});

describe('OAuth2Utils', () => {
    describe('generateAuthUrl', () => {
        it('should generate valid OAuth2 authorization URL', () => {
            const url = OAuth2Utils.generateAuthUrl({
                authUrl: 'https://app.hubspot.com/oauth/authorize',
                clientId: 'test-client-id',
                redirectUri: 'https://example.com/callback',
                scope: 'contacts companies',
                state: 'random-state',
            });

            const parsed = new URL(url);
            expect(parsed.origin + parsed.pathname).toBe('https://app.hubspot.com/oauth/authorize');
            expect(parsed.searchParams.get('client_id')).toBe('test-client-id');
            expect(parsed.searchParams.get('redirect_uri')).toBe('https://example.com/callback');
            expect(parsed.searchParams.get('response_type')).toBe('code');
            expect(parsed.searchParams.get('scope')).toBe('contacts companies');
            expect(parsed.searchParams.get('state')).toBe('random-state');
        });
    });

    describe('exchangeCodeForToken', () => {
        it('should handle successful token exchange', async () => {
            // Mock fetch for successful response
            const mockFetch = vi.fn().mockResolvedValue({
                ok: true,
                json: async () => ({
                    access_token: 'new-access-token',
                    refresh_token: 'new-refresh-token',
                    expires_in: 3600,
                    token_type: 'Bearer',
                    scope: 'contacts',
                }),
            });

            // @ts-ignore - Mock global fetch
            global.fetch = mockFetch;

            const token = await OAuth2Utils.exchangeCodeForToken({
                tokenUrl: 'https://api.hubspot.com/oauth/v1/token',
                clientId: 'test-client',
                clientSecret: 'test-secret',
                code: 'auth-code',
                redirectUri: 'https://example.com/callback',
            });

            expect(token.accessToken).toBe('new-access-token');
            expect(token.refreshToken).toBe('new-refresh-token');
            expect(token.tokenType).toBe('Bearer');
            expect(token.expiresAt).toBeGreaterThan(Date.now());
        });

        it('should handle failed token exchange', async () => {
            // Mock fetch for error response
            const mockFetch = vi.fn().mockResolvedValue({
                ok: false,
                status: 400,
                text: async () => 'Invalid authorization code',
            });

            // @ts-ignore - Mock global fetch
            global.fetch = mockFetch;

            await expect(OAuth2Utils.exchangeCodeForToken({
                tokenUrl: 'https://api.hubspot.com/oauth/v1/token',
                clientId: 'test-client',
                clientSecret: 'test-secret',
                code: 'invalid-code',
                redirectUri: 'https://example.com/callback',
            })).rejects.toThrow('Token exchange failed: 400 Invalid authorization code');
        });
    });
});
