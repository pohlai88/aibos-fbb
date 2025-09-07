/**
 * Service Adapter Registration
 * Register all available service adapters
 */

import { registerAdapter } from './factory.js';
import { HubSpotAdapter } from './hubspot.js';

// Register HubSpot adapter
registerAdapter('hubspot', HubSpotAdapter);

// Future adapters will be registered here:
// registerAdapter('salesforce', SalesforceAdapter);
// registerAdapter('shopify', ShopifyAdapter);
// registerAdapter('stripe', StripeAdapter);

// Export for convenience
export { HubSpotAdapter };
