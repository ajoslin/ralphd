#!/usr/bin/env bash
set -euo pipefail

MAX_ATTEMPTS_PER_SLICE=20
FAIL_REASON=""

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat <<'EOF'
Usage:
  ralphd.sh --project-dir /abs/project --plan /abs/or/relative/ralphd-plan.md

No dry-run mode. Single execution path.
EOF
}

log() {
  printf '[ralphd] %s\n' "$*"
}

fail() {
  printf '[ralphd][ERROR] %s\n' "$*" >&2
  exit 1
}

slugify() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//; s/-+/-/g'
}

atomic_write() {
  local target="$1"
  local content="$2"
  local tmp
  mkdir -p "$(dirname "$target")"
  tmp="$(mktemp "/tmp/ralphd.write.XXXXXX")"
  printf '%s' "$content" >"$tmp"
  mv "$tmp" "$target"
}

state_get() {
  local jq_expr="$1"
  jq -r "$jq_expr" "$RUN_JSON"
}

state_set() {
  local jq_expr="${@: -1}"
  local arg_count=$#
  local tmp
  tmp="$(mktemp "/tmp/ralphd.state.XXXXXX")"
  if (( arg_count > 1 )); then
    jq "${@:1:arg_count-1}" "$jq_expr" "$RUN_JSON" >"$tmp"
  else
    jq "$jq_expr" "$RUN_JSON" >"$tmp"
  fi
  mv "$tmp" "$RUN_JSON"
}

require_clean_git() {
  if [[ -n "$(git -C "$PROJECT_DIR" status --porcelain)" ]]; then
    fail "git tree is dirty: $1"
  fi
}

auto_commit_slice() {
  local slice_id="$1"
  local slice_title="$2"

  git -C "$PROJECT_DIR" add -A
  if git -C "$PROJECT_DIR" diff --cached --quiet; then
    log "No-op slice ${slice_id}; no commit created"
  else
    git -C "$PROJECT_DIR" commit -m "slice(${slice_id}): ${slice_title}"
  fi

  if [[ -n "$(git -C "$PROJECT_DIR" status --porcelain)" ]]; then
    fail "git tree remained dirty after auto-commit for ${slice_id}"
  fi
}

run_opencode_prompt() {
  local prompt_file="$1"
  local output_file="$2"

  local prompt_text
  prompt_text="$(cat "$prompt_file")"

  opencode run --dir "$PROJECT_DIR" "$prompt_text" | tee "$output_file"
}

run_setup_phase() {
  log "Running setup phase"

  local setup_prompt setup_log validate_log setup_attempt
  for setup_attempt in 1 2 3; do
    setup_prompt="$STATE_DIR/prompts/setup.prompt.${setup_attempt}.md"
    setup_log="$LOG_DIR/setup-attempt-${setup_attempt}.log"
    validate_log="$LOG_DIR/setup-validate-attempt-${setup_attempt}.log"

    cat >"$setup_prompt" <<EOF
$(cat "$SCRIPT_DIR/prompts/SETUP.md")

Context:
- Project directory: $PROJECT_DIR
- Plan file: $PLAN_PATH
- Plan ID: $PLAN_ID
- Required output slices path: $SLICES_PATH

Rules:
1) Create or replace $SLICES_PATH with strict JSON.
2) Use exact schema keys and no extras.
3) Every slice must include validationCommands, testFiles, expectedTestCases.
4) Do not modify files under .ralphd/* except the exact slices path above.
EOF

    run_opencode_prompt "$setup_prompt" "$setup_log"
    bun run "$SCRIPT_DIR/tools/validate.ts" validate-plan --plan "$PLAN_PATH" >/dev/null
    if bun run "$SCRIPT_DIR/tools/validate.ts" validate-slices --slices "$SLICES_PATH" >"$validate_log" 2>&1; then
      state_set '.phase = "loop" | .updatedAt = (now | todate)'
      return
    fi

    if [[ "$setup_attempt" -lt 3 ]]; then
      local repair_prompt="$STATE_DIR/prompts/setup-repair.prompt.${setup_attempt}.md"
      cat >"$repair_prompt" <<EOF
The previous setup attempt produced invalid slices.json.

Validation error:
$(cat "$validate_log")

Rewrite $SLICES_PATH with the exact required schema.
EOF
      run_opencode_prompt "$repair_prompt" "$LOG_DIR/setup-repair-${setup_attempt}.log"
    fi
  done

  fail "setup failed after 3 attempts"
}

next_slice_id() {
  jq -r '.slices[] | select(.status == "in_progress" or .status == "pending") | .id' "$SLICES_PATH" | head -n 1
}

slice_field() {
  local slice_id="$1"
  local field="$2"
  jq -r --arg id "$slice_id" ".slices[] | select(.id == \$id) | .$field" "$SLICES_PATH"
}

mark_slice_status() {
  local slice_id="$1"
  local status="$2"
  local tmp
  tmp="$(mktemp "/tmp/ralphd.slice.XXXXXX")"
  jq --arg id "$slice_id" --arg status "$status" '(.slices[] | select(.id == $id) | .status) = $status' "$SLICES_PATH" >"$tmp"
  mv "$tmp" "$SLICES_PATH"
}

append_adaptation() {
  local reason="$1"
  local change_text="$2"
  local tmp
  tmp="$(mktemp "/tmp/ralphd.slice.XXXXXX")"
  jq --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg reason "$reason" --arg change "$change_text" '.adaptations += [{timestamp:$ts,reason:$reason,changes:[$change],approvedBy:"parent"}]' "$SLICES_PATH" >"$tmp"
  mv "$tmp" "$SLICES_PATH"
}

run_execute_phase() {
  local slice_id="$1"
  local attempt="$2"
  local title intent validations

  title="$(slice_field "$slice_id" title)"
  intent="$(slice_field "$slice_id" intent)"
  validations="$(jq -r --arg id "$slice_id" '.slices[] | select(.id == $id) | .validationCommands[]' "$SLICES_PATH" | sed 's/^/- /')"

  local execute_prompt="$STATE_DIR/prompts/execute-${slice_id}.prompt.md"
  cat >"$execute_prompt" <<EOF
$(cat "$SCRIPT_DIR/prompts/EXECUTE.md")

Context:
- Slice: $slice_id ($title)
- Attempt: $attempt / $MAX_ATTEMPTS_PER_SLICE
- Intent: $intent
- Plan: $PLAN_PATH
- Slices state: $SLICES_PATH

Validation commands:
$validations
EOF

  run_opencode_prompt "$execute_prompt" "$LOG_DIR/execute-${slice_id}-attempt-${attempt}.log"
}

run_llm_validate_phase() {
  local slice_id="$1"
  local attempt="$2"
  local prompt_file out_file parsed_file

  prompt_file="$STATE_DIR/prompts/llm-validate-${slice_id}.prompt.md"
  out_file="$LOG_DIR/llm-validate-${slice_id}-attempt-${attempt}.raw.log"
  parsed_file="$LOG_DIR/llm-validate-${slice_id}-attempt-${attempt}.parsed.json"

  cat >"$prompt_file" <<EOF
$(cat "$SCRIPT_DIR/prompts/LLM_VALIDATE.md")

Context:
- Slice: $slice_id
- Plan: $PLAN_PATH
- Slices state: $SLICES_PATH
- Execute log: $LOG_DIR/execute-${slice_id}-attempt-${attempt}.log
EOF

  run_opencode_prompt "$prompt_file" "$out_file"

  if ! bun run "$SCRIPT_DIR/tools/validate.ts" validate-validator-output --input "$out_file" >"$parsed_file"; then
    printf '%s' '{"status":"FAIL","reason":"validator_contract_violation"}' >"$parsed_file"
  fi

  local status reason
  status="$(jq -r '.status' "$parsed_file")"
  reason="$(jq -r '.reason' "$parsed_file")"

  if [[ "$status" != "PASS" ]]; then
    FAIL_REASON="$reason"
    return 1
  fi

  return 0
}

run_deterministic_validation_phase() {
  local slice_id="$1"
  local command

  while IFS= read -r command; do
    [[ -z "$command" ]] && continue
    log "Running validation command: $command"
    if ! (cd "$PROJECT_DIR" && bash -lc "$command"); then
      FAIL_REASON="deterministic_validation_failed: $command"
      return 1
    fi
  done < <(jq -r --arg id "$slice_id" '.slices[] | select(.id == $id) | .validationCommands[]' "$SLICES_PATH")

  local tf pattern
  while IFS= read -r tf; do
    [[ -z "$tf" ]] && continue
    if [[ ! -f "$PROJECT_DIR/$tf" ]]; then
      FAIL_REASON="missing_test_file: $tf"
      return 1
    fi
  done < <(jq -r --arg id "$slice_id" '.slices[] | select(.id == $id) | .testFiles[]' "$SLICES_PATH")

  while IFS= read -r pattern; do
    [[ -z "$pattern" ]] && continue
    local found=0
    while IFS= read -r tf; do
      if grep -Fq "$pattern" "$PROJECT_DIR/$tf"; then
        found=1
        break
      fi
    done < <(jq -r --arg id "$slice_id" '.slices[] | select(.id == $id) | .testFiles[]' "$SLICES_PATH")
    if [[ "$found" -eq 0 ]]; then
      FAIL_REASON="expected_test_case_not_found: $pattern"
      return 1
    fi
  done < <(jq -r --arg id "$slice_id" '.slices[] | select(.id == $id) | .expectedTestCases[]' "$SLICES_PATH")

  return 0
}

run_code_review_gate() {
  local slice_id="$1"
  local attempt="$2"
  local prompt_file out_file
  local review_scope diff_files last_slice_commit

  review_scope="working-tree"
  diff_files="$(
    {
      git -C "$PROJECT_DIR" diff --name-only
      git -C "$PROJECT_DIR" diff --cached --name-only
    } | awk 'NF' | sort -u
  )"

  if [[ -z "$diff_files" ]]; then
    last_slice_commit="$(git -C "$PROJECT_DIR" log --grep="^slice(${slice_id}):" --format='%H' -n 1 || true)"
    if [[ -z "$last_slice_commit" ]]; then
      FAIL_REASON="code_review_missing_slice_commit"
      return 1
    fi
    review_scope="slice-commit:${last_slice_commit}"
    diff_files="$(git -C "$PROJECT_DIR" show --name-only --pretty=format: "$last_slice_commit" | awk 'NF' | sort -u)"
  fi

  diff_files="$(printf '%s\n' "$diff_files" | grep -Ev '^\.ralphd/' | awk 'NF' || true)"
  if [[ -z "$diff_files" ]]; then
    review_scope="slice-contract-files"
    diff_files="$(jq -r --arg id "$slice_id" '.slices[] | select(.id == $id) | .testFiles[]' "$SLICES_PATH" | awk 'NF' | sort -u)"
  fi

  if [[ -z "$diff_files" ]]; then
    FAIL_REASON="code_review_no_candidate_files"
    return 1
  fi

  prompt_file="$STATE_DIR/prompts/code-review-${slice_id}.prompt.md"
  out_file="$LOG_DIR/code-review-${slice_id}-attempt-${attempt}.log"

  cat >"$prompt_file" <<EOF
/code-review Slice ${slice_id} gate review.
Plan: $PLAN_PATH
Slices: $SLICES_PATH
Scope: $review_scope
Files:
$diff_files

Return severity labels HIGH/MEDIUM/LOW.
Any HIGH/CRITICAL blocks the slice.
EOF

  run_opencode_prompt "$prompt_file" "$out_file"

  local high_count
  high_count="$(grep -Ei '(^|[^A-Z])(HIGH|CRITICAL)[: ]' "$out_file" | grep -Eiv 'none|n/a|no high|no critical' | wc -l | tr -d ' ')"
  if [[ "$high_count" != "0" ]]; then
    FAIL_REASON="code_review_high_priority_findings"
    return 1
  fi

  return 0
}

run_counterexample_gate() {
  local slice_id="$1"
  local attempt="$2"
  local prompt_file out_file parsed_file

  prompt_file="$STATE_DIR/prompts/counterexample-${slice_id}.prompt.md"
  out_file="$LOG_DIR/counterexample-${slice_id}-attempt-${attempt}.raw.log"
  parsed_file="$LOG_DIR/counterexample-${slice_id}-attempt-${attempt}.parsed.json"

  cat >"$prompt_file" <<EOF
$(cat "$SCRIPT_DIR/prompts/COUNTEREXAMPLE.md")

Context:
- Slice: $slice_id
- Plan: $PLAN_PATH
- Slices state: $SLICES_PATH
- Attempt: $attempt / $MAX_ATTEMPTS_PER_SLICE
- In-scope validation commands:
$(jq -r --arg id "$slice_id" '.slices[] | select(.id == $id) | .validationCommands[]' "$SLICES_PATH" | sed 's/^/  - /')

You may run tests and targeted checks, but keep scope limited to this slice.
EOF

  run_opencode_prompt "$prompt_file" "$out_file"

  if ! bun run "$SCRIPT_DIR/tools/validate.ts" validate-validator-output --input "$out_file" >"$parsed_file"; then
    FAIL_REASON="counterexample_contract_violation"
    return 1
  fi

  local status reason
  status="$(jq -r '.status' "$parsed_file")"
  reason="$(jq -r '.reason' "$parsed_file")"

  if [[ "$status" != "PASS" ]]; then
    FAIL_REASON="counterexample_found: $reason"
    return 1
  fi

  return 0
}

run_repair_phase() {
  local slice_id="$1"
  local attempt="$2"
  local failure_reason="$3"
  local prompt_file

  prompt_file="$STATE_DIR/prompts/repair-${slice_id}.prompt.md"
  cat >"$prompt_file" <<EOF
$(cat "$SCRIPT_DIR/prompts/REPAIR.md")

Context:
- Slice: $slice_id
- Attempt: $attempt / $MAX_ATTEMPTS_PER_SLICE
- Failure reason: $failure_reason
- Plan: $PLAN_PATH
- Slices state: $SLICES_PATH

Repair requirements:
1) Fix only what is needed for this slice.
2) Keep implementation minimal.
3) Do not edit slices state directly.
EOF

  run_opencode_prompt "$prompt_file" "$LOG_DIR/repair-${slice_id}-attempt-${attempt}.log"
}

run_adaptation_phase() {
  local slice_id="$1"
  local attempt prompt_file log_file plan_validate_log slices_validate_log

  for attempt in 1 2 3; do
    prompt_file="$STATE_DIR/prompts/adapt-${slice_id}-attempt-${attempt}.prompt.md"
    log_file="$LOG_DIR/adapt-${slice_id}-attempt-${attempt}.log"
    plan_validate_log="$LOG_DIR/adapt-plan-validate-${slice_id}-attempt-${attempt}.log"
    slices_validate_log="$LOG_DIR/adapt-slices-validate-${slice_id}-attempt-${attempt}.log"

    cat >"$prompt_file" <<EOF
$(cat "$SCRIPT_DIR/prompts/ADAPT.md")

Context:
- Completed slice: $slice_id
- Plan: $PLAN_PATH
- Slices state: $SLICES_PATH

Rules:
1) Parent may update plan and slices for adaptation.
2) Keep changes minimal and justified.
3) If adding intermediate slices, keep id format S<number>.
4) Keep adaptations entries in strict schema:
   {"timestamp":"...","reason":"...","changes":["..."],"approvedBy":"parent"}
EOF

    run_opencode_prompt "$prompt_file" "$log_file"

    if bun run "$SCRIPT_DIR/tools/validate.ts" validate-plan --plan "$PLAN_PATH" >"$plan_validate_log" 2>&1 \
      && bun run "$SCRIPT_DIR/tools/validate.ts" validate-slices --slices "$SLICES_PATH" >"$slices_validate_log" 2>&1; then
      append_adaptation "post-slice-adaptation" "Adaptation pass completed after ${slice_id}"
      return
    fi

    if [[ "$attempt" -lt 3 ]]; then
      local repair_prompt="$STATE_DIR/prompts/adapt-repair-${slice_id}-attempt-${attempt}.prompt.md"
      cat >"$repair_prompt" <<EOF
Adaptation output broke strict contract. Rewrite plan/slices to valid schema.

Plan validation errors:
$(cat "$plan_validate_log")

Slices validation errors:
$(cat "$slices_validate_log")

Keep adaptation minimal and preserve strict schema.
EOF
      run_opencode_prompt "$repair_prompt" "$LOG_DIR/adapt-repair-${slice_id}-attempt-${attempt}.log"
    fi
  done

  fail "adaptation failed after 3 attempts for ${slice_id}"
}

init_or_resume_state() {
  if [[ -f "$RUN_JSON" ]]; then
    log "Resuming from existing state: $RUN_JSON"
    return
  fi

  atomic_write "$RUN_JSON" "$(cat <<EOF
{
  "version": 1,
  "planId": "$PLAN_ID",
  "planPath": "$PLAN_PATH",
  "phase": "setup",
  "currentSliceId": "",
  "attemptInSlice": 0,
  "lastFailureReason": "",
  "lastValidatorStatus": "",
  "createdAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "updatedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
EOF
)"
}

PROJECT_DIR=""
PLAN_INPUT=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir)
      PROJECT_DIR="$2"
      shift 2
      ;;
    --plan)
      PLAN_INPUT="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      fail "unknown arg: $1"
      ;;
  esac
done

[[ -z "$PROJECT_DIR" ]] && usage && exit 2
[[ -z "$PLAN_INPUT" ]] && usage && exit 2

[[ "$PROJECT_DIR" = /* ]] || PROJECT_DIR="$(cd "$PROJECT_DIR" && pwd)"
[[ -d "$PROJECT_DIR" ]] || fail "project dir not found: $PROJECT_DIR"

if [[ "$PLAN_INPUT" = /* ]]; then
  PLAN_PATH="$PLAN_INPUT"
else
  PLAN_PATH="$PROJECT_DIR/$PLAN_INPUT"
fi

[[ -f "$PLAN_PATH" ]] || fail "plan file missing: $PLAN_PATH"

PLAN_BASENAME="$(basename "$PLAN_PATH" .md)"
PLAN_SLUG="$(slugify "$PLAN_BASENAME")"
PLAN_HASH="$( { printf '%s\n' "$PROJECT_DIR"; printf '%s\n' "$PLAN_PATH"; cat "$PLAN_PATH"; } | shasum -a 256 | cut -c1-10 )"
PLAN_ID="${PLAN_SLUG}--${PLAN_HASH}"

STATE_DIR="$PROJECT_DIR/.ralphd/$PLAN_ID/state"
LOG_DIR="$STATE_DIR/logs"
RUN_JSON="$STATE_DIR/run.json"
SLICES_PATH="$STATE_DIR/slices.json"
LOCK_DIR="$STATE_DIR/.lock"

mkdir -p "$LOG_DIR" "$STATE_DIR/prompts"
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  fail "state lock exists: $LOCK_DIR"
fi
trap 'rmdir "$LOCK_DIR" 2>/dev/null || true' EXIT

log "Plan ID: $PLAN_ID"

bun run "$SCRIPT_DIR/tools/validate.ts" validate-plan --plan "$PLAN_PATH" >/dev/null
init_or_resume_state

phase="$(state_get '.phase')"
if [[ "$phase" == "setup" ]]; then
  run_setup_phase
fi

while true; do
  local_slice="$(next_slice_id || true)"
  if [[ -z "$local_slice" ]]; then
    state_set '.phase = "done" | .updatedAt = (now | todate)'
    log "All slices complete"
    exit 0
  fi

  current_slice="$(state_get '.currentSliceId')"
  if [[ "$current_slice" != "$local_slice" ]]; then
    state_set --arg sid "$local_slice" '.currentSliceId = $sid | .attemptInSlice = 0 | .lastFailureReason = "" | .lastValidatorStatus = "" | .phase = "loop" | .updatedAt = (now | todate)'
  fi

  attempt="$(state_get '.attemptInSlice')"
  attempt=$((attempt + 1))
  state_set --argjson n "$attempt" '.attemptInSlice = $n | .updatedAt = (now | todate)'

  if (( attempt > MAX_ATTEMPTS_PER_SLICE )); then
    state_set '.phase = "failed" | .lastFailureReason = "slice_max_attempts_exceeded" | .updatedAt = (now | todate)'
    fail "slice ${local_slice} exceeded ${MAX_ATTEMPTS_PER_SLICE} attempts"
  fi

  mark_slice_status "$local_slice" "in_progress"
  run_execute_phase "$local_slice" "$attempt"

  FAIL_REASON=""
  if ! run_llm_validate_phase "$local_slice" "$attempt"; then
    failure_reason="$FAIL_REASON"
    state_set --arg reason "$failure_reason" '.lastFailureReason = $reason | .lastValidatorStatus = "FAIL" | .updatedAt = (now | todate)'
    run_repair_phase "$local_slice" "$attempt" "$failure_reason"
    continue
  fi
  state_set '.lastValidatorStatus = "PASS" | .updatedAt = (now | todate)'

  FAIL_REASON=""
  if ! run_deterministic_validation_phase "$local_slice"; then
    failure_reason="$FAIL_REASON"
    state_set --arg reason "$failure_reason" '.lastFailureReason = $reason | .updatedAt = (now | todate)'
    run_repair_phase "$local_slice" "$attempt" "$failure_reason"
    continue
  fi

  FAIL_REASON=""
  if ! run_code_review_gate "$local_slice" "$attempt"; then
    failure_reason="$FAIL_REASON"
    state_set --arg reason "$failure_reason" '.lastFailureReason = $reason | .updatedAt = (now | todate)'
    run_repair_phase "$local_slice" "$attempt" "$failure_reason"
    continue
  fi

  FAIL_REASON=""
  if ! run_counterexample_gate "$local_slice" "$attempt"; then
    failure_reason="$FAIL_REASON"
    state_set --arg reason "$failure_reason" '.lastFailureReason = $reason | .updatedAt = (now | todate)'
    run_repair_phase "$local_slice" "$attempt" "$failure_reason"
    continue
  fi

  mark_slice_status "$local_slice" "passed"
  auto_commit_slice "$local_slice" "$(slice_field "$local_slice" title)"
  require_clean_git "after slice completion"

  run_adaptation_phase "$local_slice"
  git -C "$PROJECT_DIR" add -A
  if ! git -C "$PROJECT_DIR" diff --cached --quiet; then
    git -C "$PROJECT_DIR" commit -m "slice(${local_slice}): adaptation"
  fi
  require_clean_git "after adaptation"
  state_set '.attemptInSlice = 0 | .lastFailureReason = "" | .updatedAt = (now | todate)'
done
