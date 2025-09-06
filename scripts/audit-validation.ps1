# AI-BOS BFF Audit Validation Script
# PowerShell-native audit execution and validation

Write-Host "🔍 AI-BOS BFF Comprehensive Audit Execution" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan

$ErrorActionPreference = "Continue"
$auditResults = @{}

function Run-AuditTest {
    param(
        [string]$Name,
        [string]$Command,
        [string[]]$Arguments = @(),
        [bool]$Required = $true
    )
    
    Write-Host "`n📋 Running: $Name" -ForegroundColor Yellow
    Write-Host ("-" * 50)
    
    $startTime = Get-Date
    
    try {
        $process = Start-Process -FilePath $Command -ArgumentList $Arguments -Wait -PassThru -NoNewWindow
        $duration = (Get-Date) - $startTime
        
        $result = @{
            Name     = $Name
            Success  = ($process.ExitCode -eq 0)
            ExitCode = $process.ExitCode
            Duration = $duration.TotalMilliseconds
            Required = $Required
        }
        
        if ($result.Success) {
            Write-Host "✅ $Name completed successfully ($([math]::Round($duration.TotalMilliseconds))ms)" -ForegroundColor Green
        }
        else {
            Write-Host "❌ $Name failed with exit code $($process.ExitCode) ($([math]::Round($duration.TotalMilliseconds))ms)" -ForegroundColor Red
        }
        
        $auditResults[$Name] = $result
        return $result
    }
    catch {
        $duration = (Get-Date) - $startTime
        Write-Host "❌ $Name failed with error: $($_.Exception.Message)" -ForegroundColor Red
        
        $auditResults[$Name] = @{
            Name     = $Name
            Success  = $false
            Error    = $_.Exception.Message
            Duration = $duration.TotalMilliseconds
            Required = $Required
        }
        return $auditResults[$Name]
    }
}

# Core Build and Type Safety Audit
Write-Host "`n🏗️ Core Infrastructure Audit" -ForegroundColor Magenta
Run-AuditTest -Name "Build Audit" -Command "pnpm" -Arguments @("build") -Required $true
Run-AuditTest -Name "Type Check Audit" -Command "pnpm" -Arguments @("type-check") -Required $true
Run-AuditTest -Name "Lint Audit" -Command "pnpm" -Arguments @("lint") -Required $true

# Security Audit Suite
Write-Host "`n🔒 Security Audit Suite" -ForegroundColor Magenta
Run-AuditTest -Name "Security Tests" -Command "pnpm" -Arguments @("exec", "vitest", "run", "tests/audit/security-audit.test.ts", "--reporter=dot") -Required $true

# Performance Audit Suite  
Write-Host "`n⚡ Performance Audit Suite" -ForegroundColor Magenta
Run-AuditTest -Name "Performance Tests" -Command "pnpm" -Arguments @("exec", "vitest", "run", "tests/audit/performance-audit.test.ts", "--reporter=dot") -Required $true

# Functionality Audit Suite
Write-Host "`n⚙️ Functionality Audit Suite" -ForegroundColor Magenta
Run-AuditTest -Name "Unit Tests" -Command "pnpm" -Arguments @("exec", "vitest", "run", "tests/unit", "--reporter=dot") -Required $true
Run-AuditTest -Name "Integration Tests" -Command "pnpm" -Arguments @("exec", "vitest", "run", "tests/integration", "--reporter=dot") -Required $true
Run-AuditTest -Name "Contract Tests" -Command "pnpm" -Arguments @("exec", "vitest", "run", "tests/contracts", "--reporter=dot") -Required $true

# Coverage Audit
Write-Host "`n📊 Coverage Audit Suite" -ForegroundColor Magenta
Run-AuditTest -Name "Test Coverage" -Command "pnpm" -Arguments @("test:ci") -Required $false

# Production Readiness Audit
Write-Host "`n🚀 Production Readiness Audit" -ForegroundColor Magenta
Run-AuditTest -Name "Production Validation" -Command "node" -Arguments @("scripts/validate-production.mjs") -Required $false

# Generate Summary Report
Write-Host "`n📊 Audit Summary Report" -ForegroundColor Cyan
Write-Host "========================" -ForegroundColor Cyan

$totalTests = $auditResults.Count
$passedTests = ($auditResults.Values | Where-Object { $_.Success }).Count
$failedTests = ($auditResults.Values | Where-Object { -not $_.Success }).Count
$requiredTests = ($auditResults.Values | Where-Object { $_.Required }).Count
$requiredPassed = ($auditResults.Values | Where-Object { $_.Required -and $_.Success }).Count

Write-Host "`nOverall Results:"
Write-Host "  Total Audits: $totalTests"
Write-Host "  Passed: $passedTests" -ForegroundColor Green
Write-Host "  Failed: $failedTests" -ForegroundColor $(if ($failedTests -eq 0) { "Green" } else { "Red" })
Write-Host "  Required Passed: $requiredPassed/$requiredTests" -ForegroundColor $(if ($requiredPassed -eq $requiredTests) { "Green" } else { "Red" })

if ($passedTests -eq $totalTests) {
    Write-Host "`n🎉 ALL AUDITS PASSED! BFF IS PRODUCTION READY!" -ForegroundColor Green
    $overallSuccess = $true
}
elseif ($requiredPassed -eq $requiredTests) {
    Write-Host "`n⚠️ CORE AUDITS PASSED - Some optional audits failed" -ForegroundColor Yellow
    $overallSuccess = $true
}
else {
    Write-Host "`n❌ AUDIT FAILURES DETECTED - Review and fix before production" -ForegroundColor Red
    $overallSuccess = $false
}

Write-Host "`nDetailed Results:"
foreach ($audit in $auditResults.GetEnumerator()) {
    $name = $audit.Key
    $result = $audit.Value
    $status = if ($result.Success) { "✅" } else { "❌" }
    $required = if ($result.Required) { "[REQUIRED]" } else { "[OPTIONAL]" }
    $duration = if ($result.Duration) { "$([math]::Round($result.Duration))ms" } else { "N/A" }
    
    Write-Host "  $status $name $required ($duration)"
    
    if (-not $result.Success -and $result.Error) {
        Write-Host "    Error: $($result.Error)" -ForegroundColor Red
    }
}

Write-Host "`n🎯 Next Steps:"
if ($overallSuccess) {
    Write-Host "  ✅ Your BFF is ready for production deployment!"
    Write-Host "  🚀 Run: docker-compose -f docker-compose.production.yml up -d"
    Write-Host "  📊 Monitor: http://localhost:3001 (Grafana)"
    Write-Host "  🔍 Health: http://localhost:3000/api/health"
}
else {
    Write-Host "  🔧 Fix the failed required audits above"
    Write-Host "  🔄 Re-run: powershell -ExecutionPolicy Bypass -File scripts/audit-validation.ps1"
    Write-Host "  📚 Check: COMPREHENSIVE_AUDIT_REPORT.md for details"
}

# Save results to file
$reportFile = "audit-results-$(Get-Date -Format 'yyyy-MM-dd-HHmmss').json"
$auditResults | ConvertTo-Json -Depth 3 | Out-File $reportFile
Write-Host "`n📄 Audit results saved: $reportFile"

# Exit with appropriate code
exit $(if ($overallSuccess) { 0 } else { 1 })
