# AI-BOS BFF Pull Request - Evidence Required

## 🎯 **Evidence-First Development Checklist**

**CRITICAL**: All PRs must provide evidence artifacts before merge.

### 📊 **Required Evidence Links**

- [ ] **Coverage Report**: Link to `acceptance/latest/coverage/index.html`
- [ ] **Performance Results**: Link to `acceptance/latest/k6/results.json`
- [ ] **Evidence Scoreboard**: Link to `acceptance/latest/index.html`
- [ ] **Specific Dated Run**: Link to `acceptance/YYYY-MM-DD/` that passed all gates

### 🚨 **Quality Gates (Must Pass)**

- [ ] **Coverage ≥90%**: Lines, branches, functions, statements
- [ ] **Performance Budgets**: P95 ≤800ms uncached, ≤500ms cached
- [ ] **Build Quality**: Zero TypeScript/lint errors
- [ ] **Tests Passing**: All unit and integration tests green

### 🔄 **Contract Changes**

- [ ] **OpenAPI Diff**: No breaking changes (or version bump provided)
- [ ] **Envelope Format**: No changes to canonical envelope structure
- [ ] **Error Codes**: No changes to error code taxonomy

### 📋 **Evidence Artifacts Updated**

- [ ] **Latest Binder**: `acceptance/latest/` reflects this PR's changes
- [ ] **Scoreboard**: HTML dashboard shows green status
- [ ] **Test Results**: All new tests included in coverage
- [ ] **Performance**: No regression in latency or throughput

## 📝 **Change Description**

### What Changed

<!-- Describe the changes in this PR -->

### Evidence Impact

<!-- How do these changes affect the evidence artifacts? -->

### Performance Impact

<!-- Any expected performance impact? -->

## 🧪 **Testing Strategy**

### New Tests Added

<!-- List any new test files or test cases added -->

### Coverage Impact

<!-- Expected coverage change (increase/maintain) -->

### Integration Impact

<!-- How do changes affect ERP integration or external dependencies? -->

## 🚀 **Deployment Notes**

### Configuration Changes

<!-- Any environment variable or config changes -->

### Breaking Changes

<!-- Any breaking changes requiring version bump -->

### Rollback Plan

<!-- How to rollback if issues arise -->

---

## 🎊 **Pre-Merge Checklist**

**Reviewer**: Verify all evidence links work and show green status before approving.

- [ ] All evidence gates passing
- [ ] Performance budgets honored
- [ ] No breaking changes without version bump
- [ ] Evidence binder updated with this PR's artifacts

**Merge Criteria**: All checkboxes ✅ + evidence artifacts green + reviewer approval.

---

**Evidence-First Development**: Every claim must have proof! 🎯
