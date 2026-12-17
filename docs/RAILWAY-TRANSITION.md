# Railway transition for AJTool

Railway ends legacy Config as Code support on 2027-01-01. Inspect the source icon of each effective setting under Deployments → Details before changing it. New services require explicit settings or Infrastructure as Code. Do not switch the shared project to an authoritative whole-project definition.

Use the repository root for both builds. Set the builder to Dockerfile. For calculate-cpk-ppk use docker/calculate_cpk_ppk.Dockerfile and for run-msa-analysis use docker/run_msa_analysis.Dockerfile. Use node src/server.js in /app, PORT from Railway, /ready with a 30 second timeout, one replica per service and ON_FAILURE with five retries. Keep /health for liveness. Confirm actual regional counts and overlap separately.

For the isolated demonstration, create two new service names and separate domains. In a clean, authorized project checkout inspect current settings with railway config pull. Keep generated configuration private. Model only the new services in an AJTool partial with explicit Dockerfile paths. Review railway config plan and reject any change to the existing services, shared Postgres, networks or other tools. Use separate migrated 004 copies, verified Logto callbacks and scopes, a central SELECT-only connection, CORE_PUBLISH=shadow and POLL_ENABLED=false. Test two accounts, tenant isolation and replay using the acceptance checklist. Do not point the production workflow at these services.

For the official transition use the per-replica freeze, verified restore and rollback procedure in ORCA-ORGANIZATION-ACCEPTANCE.md. Preserve the current RAM processes until recovery is proven. Configure environment reviewers, verify each token target and record RECOVERY_APPROVED_SHA only in the approved service environment after recovery verification. Never set it globally. Dispatch the reviewed main commit for one service at a time. Clear the approval variable immediately afterwards. The runner stamps the checkout revision into the uploaded source. A readiness mismatch requires investigation while both sources of state are retained. Never retry deployment automatically.

References
- https://docs.railway.com/config-as-code
- https://docs.railway.com/infrastructure-as-code/reference
