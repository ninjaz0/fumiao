ALTER TABLE workspace_agent_policies
  DROP CONSTRAINT workspace_agent_policies_execution_policy_check,
  ADD CONSTRAINT workspace_agent_policies_execution_policy_check
    CHECK (execution_policy IN ('plan_only', 'propose_and_confirm', 'auto_within_budget', 'auto_unlimited'));
