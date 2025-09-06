export default function HomePage() {
    return (
        <div style={{ padding: '2rem' }}>
            <h1>🚀 AI-BOS BFF - Production Ready!</h1>
            <p>Your Backend for Frontend is now fully functional!</p>

            <div style={{ marginTop: '2rem' }}>
                <h2>📡 API Endpoints</h2>
                <ul>
                    <li>
                        <a href="/api/health" target="_blank" rel="noopener noreferrer">
                            /api/health - Health Check
                        </a>
                    </li>
                    <li>
                        <a href="/api/health?deep=true" target="_blank" rel="noopener noreferrer">
                            /api/health?deep=true - Deep Health Check
                        </a>
                    </li>
                    <li>
                        <a href="/api/erp/resource/Customer?limit=5" target="_blank" rel="noopener noreferrer">
                            /api/erp/resource/Customer - Customer List (requires ERP connection)
                        </a>
                    </li>
                </ul>
            </div>

            <div style={{ marginTop: '2rem' }}>
                <h2>✅ Features Implemented</h2>
                <ul>
                    <li>✅ Framework-agnostic core package</li>
                    <li>✅ Next.js adapter with App Router</li>
                    <li>✅ Security validation and allow-lists</li>
                    <li>✅ Circuit breaker pattern</li>
                    <li>✅ Token bucket rate limiting</li>
                    <li>✅ Redis/Memory KV storage</li>
                    <li>✅ ERP client integration</li>
                    <li>✅ Health checks (shallow + deep)</li>
                    <li>✅ TypeScript strict mode compliance</li>
                    <li>✅ Zero build/lint errors</li>
                </ul>
            </div>

            <div style={{ marginTop: '2rem' }}>
                <h2>🔧 Next Steps</h2>
                <ol>
                    <li>Configure your ERP connection in <code>.env.local</code></li>
                    <li>Test the API endpoints above</li>
                    <li>Run the evidence collection: <code>pnpm evidence:all</code></li>
                    <li>Validate performance benchmarks</li>
                </ol>
            </div>
        </div>
    );
}
