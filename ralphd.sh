#!/usr/bin/env bash
set -euo pipefail

MAX_ATTEMPTS_PER_SLICE=20
MAX_STAGNATION_PER_SLICE=4
STAGNATION_SWITCH_THRESHOLD=2
FAIL_REASON=""
SANDBOX_MODE=false
UI_ENABLED=true
UI_VISIBLE=1
UI_SHOW_LOG_TAIL=0
UI_DIRTY=1
UI_PHASE_LABEL="idle"
UI_CURRENT_LOG_FILE=""
UI_GATE_LLM="pending"
UI_GATE_DET="pending"
UI_GATE_REVIEW="pending"
UI_GATE_COUNTER="pending"
UI_STTY_ORIG=""
EVENT_FILE=""

EXIT_COMPLETE=0
EXIT_USAGE=2
EXIT_SETUP_FAILED=20
EXIT_SLICE_MAX_ATTEMPTS=21
EXIT_STAGNATION_EXCEEDED=22
EXIT_CONTRACT_FAILED=23
EXIT_STATE_LOCKED=24
EXIT_REVIEW_SCOPE_FAILED=25

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

ui_enable_key_mode() {
  if [[ "$UI_ENABLED" != "true" ]]; then
    return
  fi
  stty -icanon -echo min 0 time 1 2>/dev/null || true
}

ui_disable_key_mode() {
  if [[ "$UI_ENABLED" != "true" ]]; then
    return
  fi
  if [[ -n "$UI_STTY_ORIG" ]]; then
    stty "$UI_STTY_ORIG" 2>/dev/null || true
  fi
}

ui_init() {
  if [[ "$UI_ENABLED" != "true" ]]; then
    return
  fi
  if [[ ! -t 0 || ! -t 1 ]]; then
    UI_ENABLED=false
    return
  fi

  UI_STTY_ORIG="$(stty -g 2>/dev/null || true)"
  ui_enable_key_mode
  tput civis 2>/dev/null || true
  UI_DIRTY=1
}

ui_cleanup() {
  if [[ "$UI_ENABLED" != "true" ]]; then
    return
  fi
  ui_disable_key_mode
  tput sgr0 2>/dev/null || true
  tput cnorm 2>/dev/null || true
}

ui_mark_dirty() {
  UI_DIRTY=1
}

ui_append_event() {
  local message="$1"
  if [[ -n "$EVENT_FILE" ]]; then
    printf '%s  %s\n' "$(date +%H:%M:%S)" "$message" >>"$EVENT_FILE"
  fi
  ui_mark_dirty
}

ui_set_phase() {
  UI_PHASE_LABEL="$1"
  ui_mark_dirty
}

ui_set_log_file() {
  UI_CURRENT_LOG_FILE="$1"
  ui_mark_dirty
}

ui_reset_gates() {
  UI_GATE_LLM="pending"
  UI_GATE_DET="pending"
  UI_GATE_REVIEW="pending"
  UI_GATE_COUNTER="pending"
  ui_mark_dirty
}

ui_set_gate() {
  local gate="$1"
  local status="$2"
  case "$gate" in
    llm) UI_GATE_LLM="$status" ;;
    deterministic) UI_GATE_DET="$status" ;;
    review) UI_GATE_REVIEW="$status" ;;
    counterexample) UI_GATE_COUNTER="$status" ;;
  esac
  ui_mark_dirty
}

ui_prompt_steering() {
  if [[ "$UI_ENABLED" != "true" ]]; then
    return
  fi

  ui_disable_key_mode
  tput cnorm 2>/dev/null || true
  printf '\n[ralphd-ui] steering> '

  local line=""
  IFS= read -r line || true

  ui_enable_key_mode
  tput civis 2>/dev/null || true
  if [[ -n "$line" ]]; then
    printf '%s\n' "$line" >>"$STEERING_FILE"
    ui_append_event "steering queued: $line"
  else
    ui_append_event "steering ignored (empty line)"
  fi
}

ui_toggle_log_tail() {
  if [[ "$UI_SHOW_LOG_TAIL" -eq 1 ]]; then
    UI_SHOW_LOG_TAIL=0
    ui_append_event "log tail hidden"
  else
    UI_SHOW_LOG_TAIL=1
    ui_append_event "log tail shown"
  fi
}

ui_toggle_dashboard() {
  if [[ "$UI_VISIBLE" -eq 1 ]]; then
    UI_VISIBLE=0
    tput clear 2>/dev/null || true
    printf '[ralphd-ui] dashboard hidden; press q to show\n' >/dev/tty
  else
    UI_VISIBLE=1
    ui_append_event "dashboard shown"
  fi
  ui_mark_dirty
}

ui_poll_key() {
  if [[ "$UI_ENABLED" != "true" ]]; then
    return
  fi

  local key
  if IFS= read -rsn1 key 2>/dev/null; then
    case "$key" in
      s) ui_prompt_steering ;;
      l) ui_toggle_log_tail ;;
      q) ui_toggle_dashboard ;;
    esac
  fi
}

ui_render_dashboard() {
  if [[ "$UI_ENABLED" != "true" || "$UI_VISIBLE" -ne 1 ]]; then
    return
  fi

  local current_slice attempt stagnation failure_class
  current_slice="-"
  attempt=0
  stagnation=0
  failure_class="none"

  if [[ -f "${RUN_JSON:-}" ]]; then
    current_slice="$(jq -r '.currentSliceId // "-"' "$RUN_JSON")"
    attempt="$(jq -r '.attemptInSlice // 0' "$RUN_JSON")"
    stagnation="$(jq -r '.stagnationCount // 0' "$RUN_JSON")"
    failure_class="$(jq -r '.lastFailureClass // "none"' "$RUN_JSON")"
  fi

  tput cup 0 0 2>/dev/null || true
  tput ed 2>/dev/null || true
  printf 'ralphd  plan: %s  slice: %s  phase: %s  attempt: %s/%s\n' "$PLAN_ID" "$current_slice" "$UI_PHASE_LABEL" "$attempt" "$MAX_ATTEMPTS_PER_SLICE"
  printf 'failure: %s  stagnation: %s/%s\n' "$failure_class" "$stagnation" "$MAX_STAGNATION_PER_SLICE"
  printf 'gates: llm=%s  deterministic=%s  review=%s  counterexample=%s\n' "$UI_GATE_LLM" "$UI_GATE_DET" "$UI_GATE_REVIEW" "$UI_GATE_COUNTER"
  printf 'keys: [s] steer  [l] log tail  [q] hide/show dashboard\n'

  printf '\nrecent events\n'
  if [[ -f "$EVENT_FILE" ]] && [[ -s "$EVENT_FILE" ]]; then
    tail -n 8 "$EVENT_FILE"
  else
    printf '<none>\n'
  fi

  printf '\nsteering queue preview\n'
  if [[ -f "$STEERING_FILE" ]] && [[ -s "$STEERING_FILE" ]]; then
    tail -n 6 "$STEERING_FILE"
  else
    printf '<empty>\n'
  fi

  if [[ "$UI_SHOW_LOG_TAIL" -eq 1 ]]; then
    printf '\nlog tail (%s)\n' "${UI_CURRENT_LOG_FILE:-none}"
    if [[ -n "$UI_CURRENT_LOG_FILE" ]] && [[ -f "$UI_CURRENT_LOG_FILE" ]]; then
      tail -n 12 "$UI_CURRENT_LOG_FILE"
    else
      printf '<no log yet>\n'
    fi
  fi
}

ui_tick() {
  if [[ "$UI_ENABLED" != "true" ]]; then
    return
  fi
  ui_poll_key
  if [[ "$UI_DIRTY" -eq 1 ]]; then
    ui_render_dashboard
    UI_DIRTY=0
  fi
}

ui_wait_for_pid() {
  local pid="$1"
  while kill -0 "$pid" 2>/dev/null; do
    ui_tick
    sleep 0.1
  done
  wait "$pid"
}

usage() {
  cat <<'EOF'
Usage:
  ralphd.sh --project-dir /abs/project --plan /abs/or/relative/ralphd-plan.md [--sandbox] [--plain]
  ralphd.sh steer <plan_id> "message" [--project-dir /abs/project]

No dry-run mode. Single execution path.
Default mode is interactive UI (single process). Use --plain for CI/headless output.
EOF
}

log() {
  printf '[ralphd] %s\n' "$*"
}

fail() {
  printf '[ralphd][ERROR] %s\n' "$*" >&2
  exit 1
}

fail_code() {
  local code="$1"
  shift
  local reason="$*"
  printf '[ralphd][ERROR][code=%s] %s\n' "$code" "$reason" >&2
  if [[ -n "${RUN_JSON:-}" && -f "${RUN_JSON:-}" ]]; then
    state_set --arg reason "$reason" --argjson code "$code" '.phase = "failed" | .lastFailureReason = $reason | .lastExitCode = $code | .updatedAt = (now | todate)'
  fi
  exit "$code"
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

  ui_set_log_file "$output_file"
  if [[ "$UI_ENABLED" == "true" ]]; then
    if [[ "$SANDBOX_MODE" == "true" ]]; then
      (cd "$PROJECT_DIR" && docker sandbox run opencode . -- run --dir "$PROJECT_DIR" "$prompt_text") >"$output_file" 2>&1 &
    else
      opencode run --dir "$PROJECT_DIR" "$prompt_text" >"$output_file" 2>&1 &
    fi
    ui_wait_for_pid "$!"
  else
    if [[ "$SANDBOX_MODE" == "true" ]]; then
      (cd "$PROJECT_DIR" && docker sandbox run opencode . -- run --dir "$PROJECT_DIR" "$prompt_text") | tee "$output_file"
    else
      opencode run --dir "$PROJECT_DIR" "$prompt_text" | tee "$output_file"
    fi
  fi
}

run_setup_phase() {
  log "Running setup phase"
  ui_set_phase "setup"
  ui_append_event "setup phase started"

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

Steering queue:
${STEERING_CONTEXT:-<none>}

Rules:
1) Create or replace $SLICES_PATH with strict JSON.
2) Use exact schema keys and no extras.
3) Every slice must include validationCommands, testFiles, expectedTestCases.
4) Do not modify files under .ralphd/* except the exact slices path above.
EOF

    run_opencode_prompt "$setup_prompt" "$setup_log"
    bun run "$SCRIPT_DIR/tools/validate.ts" validate-plan --plan "$PLAN_PATH" >/dev/null
    if bun run "$SCRIPT_DIR/tools/validate.ts" validate-slices --slices "$SLICES_PATH" >"$validate_log" 2>&1; then
      ui_append_event "setup validation passed"
      state_set '.phase = "loop" | .updatedAt = (now | todate)'
      return
    fi

    ui_append_event "setup validation failed (attempt ${setup_attempt})"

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

  fail_code "$EXIT_SETUP_FAILED" "setup failed after 3 attempts"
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

classify_failure() {
  local reason="$1"
  case "$reason" in
    validator_contract_violation|counterexample_contract_violation)
      printf '%s' "contract"
      ;;
    deterministic_validation_failed:*|missing_test_file:*|expected_test_case_not_found:*|slice_max_attempts_exceeded)
      printf '%s' "validation"
      ;;
    code_review_*)
      printf '%s' "review"
      ;;
    counterexample_found:*)
      printf '%s' "counterexample"
      ;;
    adaptation_*)
      printf '%s' "adaptation"
      ;;
    setup_*)
      printf '%s' "setup"
      ;;
    *)
      printf '%s' "unknown"
      ;;
  esac
}

update_slice_runtime() {
  local slice_id="$1"
  local failure_class="$2"
  local failure_reason="$3"
  local attempts="$4"
  local stagnation_count="$5"
  local progress_score="$6"
  local decision="$7"
  local tmp
  tmp="$(mktemp "/tmp/ralphd.slice.XXXXXX")"
  jq \
    --arg id "$slice_id" \
    --arg failureClass "$failure_class" \
    --arg failureReason "$failure_reason" \
    --arg decision "$decision" \
    --argjson attempts "$attempts" \
    --argjson stagnation "$stagnation_count" \
    --argjson score "$progress_score" \
    '(.slices[] | select(.id == $id) | .failureClass) = $failureClass
     | (.slices[] | select(.id == $id) | .lastFailureReason) = $failureReason
     | (.slices[] | select(.id == $id) | .attempts) = $attempts
     | (.slices[] | select(.id == $id) | .stagnationCount) = $stagnation
     | (.slices[] | select(.id == $id) | .progressScore) = $score
     | (.slices[] | select(.id == $id) | .lastDecision) = $decision' \
    "$SLICES_PATH" >"$tmp"
  mv "$tmp" "$SLICES_PATH"
}

consume_steering_instructions() {
  if [[ ! -f "$STEERING_FILE" ]]; then
    printf '%s' ""
    return
  fi
  if [[ ! -s "$STEERING_FILE" ]]; then
    printf '%s' ""
    return
  fi
  cat "$STEERING_FILE"
  : >"$STEERING_FILE"
}

run_execute_phase() {
  local slice_id="$1"
  local attempt="$2"
  local title intent validations

  title="$(slice_field "$slice_id" title)"
  intent="$(slice_field "$slice_id" intent)"
  validations="$(jq -r --arg id "$slice_id" '.slices[] | select(.id == $id) | .validationCommands[]' "$SLICES_PATH" | sed 's/^/- /')"

  local execute_prompt="$STATE_DIR/prompts/execute-${slice_id}.prompt.md"
  ui_set_phase "execute"
  ui_append_event "execute started for ${slice_id} attempt ${attempt}"
  cat >"$execute_prompt" <<EOF
$(cat "$SCRIPT_DIR/prompts/EXECUTE.md")

Context:
- Slice: $slice_id ($title)
- Intent: $intent
- Plan: $PLAN_PATH
- Slices state: $SLICES_PATH

Steering queue:
${STEERING_CONTEXT:-<none>}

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
  ui_set_phase "llm_validate"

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
    ui_set_gate llm fail
    ui_append_event "llm validate failed: ${reason}"
    return 1
  fi

  ui_set_gate llm pass
  ui_append_event "llm validate passed"
  return 0
}

run_deterministic_validation_phase() {
  local slice_id="$1"
  local attempt="$2"
  local command
  local out_file
  out_file="$LOG_DIR/deterministic-${slice_id}-attempt-${attempt}.log"

  ui_set_phase "deterministic_validate"
  ui_set_log_file "$out_file"

  while IFS= read -r command; do
    [[ -z "$command" ]] && continue
    log "Running validation command: $command"
    if [[ "$UI_ENABLED" == "true" ]]; then
      (cd "$PROJECT_DIR" && bash -lc "$command") >>"$out_file" 2>&1 &
      if ! ui_wait_for_pid "$!"; then
        FAIL_REASON="deterministic_validation_failed: $command"
        ui_set_gate deterministic fail
        ui_append_event "deterministic validation failed: $command"
        return 1
      fi
    elif ! (cd "$PROJECT_DIR" && bash -lc "$command"); then
      FAIL_REASON="deterministic_validation_failed: $command"
      ui_set_gate deterministic fail
      ui_append_event "deterministic validation failed: $command"
      return 1
    fi
  done < <(jq -r --arg id "$slice_id" '.slices[] | select(.id == $id) | .validationCommands[]' "$SLICES_PATH")

  local tf pattern
  while IFS= read -r tf; do
    [[ -z "$tf" ]] && continue
    if [[ ! -f "$PROJECT_DIR/$tf" ]]; then
      FAIL_REASON="missing_test_file: $tf"
      ui_set_gate deterministic fail
      ui_append_event "deterministic missing test file: $tf"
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
      ui_set_gate deterministic fail
      ui_append_event "deterministic expected case not found"
      return 1
    fi
  done < <(jq -r --arg id "$slice_id" '.slices[] | select(.id == $id) | .expectedTestCases[]' "$SLICES_PATH")

  ui_set_gate deterministic pass
  ui_append_event "deterministic validation passed"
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
  ui_set_phase "code_review_gate"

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
    ui_set_gate review fail
    ui_append_event "code review gate failed"
    return 1
  fi

  ui_set_gate review pass
  ui_append_event "code review gate passed"
  return 0
}

run_counterexample_gate() {
  local slice_id="$1"
  local attempt="$2"
  local prompt_file out_file parsed_file

  prompt_file="$STATE_DIR/prompts/counterexample-${slice_id}.prompt.md"
  out_file="$LOG_DIR/counterexample-${slice_id}-attempt-${attempt}.raw.log"
  parsed_file="$LOG_DIR/counterexample-${slice_id}-attempt-${attempt}.parsed.json"
  ui_set_phase "counterexample_gate"

  cat >"$prompt_file" <<EOF
$(cat "$SCRIPT_DIR/prompts/COUNTEREXAMPLE.md")

Context:
- Slice: $slice_id
- Plan: $PLAN_PATH
- Slices state: $SLICES_PATH
- In-scope validation commands:
$(jq -r --arg id "$slice_id" '.slices[] | select(.id == $id) | .validationCommands[]' "$SLICES_PATH" | sed 's/^/  - /')

You may run tests and targeted checks, but keep scope limited to this slice.
EOF

  run_opencode_prompt "$prompt_file" "$out_file"

  if ! bun run "$SCRIPT_DIR/tools/validate.ts" validate-validator-output --input "$out_file" >"$parsed_file"; then
    FAIL_REASON="counterexample_contract_violation"
    ui_set_gate counterexample fail
    ui_append_event "counterexample gate contract violation"
    return 1
  fi

  local status reason
  status="$(jq -r '.status' "$parsed_file")"
  reason="$(jq -r '.reason' "$parsed_file")"

  if [[ "$status" != "PASS" ]]; then
    FAIL_REASON="counterexample_found: $reason"
    ui_set_gate counterexample fail
    ui_append_event "counterexample gate failed: ${reason}"
    return 1
  fi

  ui_set_gate counterexample pass
  ui_append_event "counterexample gate passed"
  return 0
}

run_repair_phase() {
  local slice_id="$1"
  local attempt="$2"
  local failure_reason="$3"
  local failure_class="$4"
  local repair_mode="$5"
  local prompt_file

  prompt_file="$STATE_DIR/prompts/repair-${slice_id}.prompt.md"
  ui_set_phase "repair"
  ui_append_event "repair started (${repair_mode})"
  cat >"$prompt_file" <<EOF
$(cat "$SCRIPT_DIR/prompts/REPAIR.md")

Context:
- Slice: $slice_id
- Failure reason: $failure_reason
- Failure class: $failure_class
- Repair mode: $repair_mode
- Plan: $PLAN_PATH
- Slices state: $SLICES_PATH

Steering queue:
${STEERING_CONTEXT:-<none>}

Repair requirements:
1) Fix only what is needed for this slice.
2) Keep implementation minimal.
3) Do not edit slices state directly.
4) If Repair mode is TACTIC_SWITCH, use a different approach than previous attempt.
EOF

  run_opencode_prompt "$prompt_file" "$LOG_DIR/repair-${slice_id}-attempt-${attempt}.log"
}

handle_slice_failure() {
  local slice_id="$1"
  local attempt="$2"
  local failure_reason="$3"
  local progress_score="$4"

  local failure_class signature previous_signature stagnation_count repair_mode
  failure_class="$(classify_failure "$failure_reason")"
  signature="${failure_class}|${failure_reason}"
  previous_signature="$(state_get '.lastFailureSignature // ""')"
  stagnation_count="$(state_get '.stagnationCount // 0')"

  if [[ "$signature" == "$previous_signature" ]]; then
    stagnation_count=$((stagnation_count + 1))
  else
    stagnation_count=0
  fi

  state_set \
    --arg reason "$failure_reason" \
    --arg class "$failure_class" \
    --arg sig "$signature" \
    --argjson st "$stagnation_count" \
    '.lastFailureReason = $reason
      | .lastFailureClass = $class
      | .lastFailureSignature = $sig
      | .stagnationCount = $st
      | .lastValidatorStatus = "FAIL"
      | .updatedAt = (now | todate)'

  update_slice_runtime "$slice_id" "$failure_class" "$failure_reason" "$attempt" "$stagnation_count" "$progress_score" "repair"

  if (( stagnation_count >= MAX_STAGNATION_PER_SLICE )); then
    fail_code "$EXIT_STAGNATION_EXCEEDED" "slice ${slice_id} stagnated on repeated failure signature"
  fi

  repair_mode="STANDARD"
  if (( stagnation_count >= STAGNATION_SWITCH_THRESHOLD )); then
    repair_mode="TACTIC_SWITCH"
  fi

  run_repair_phase "$slice_id" "$attempt" "$failure_reason" "$failure_class" "$repair_mode"
}

run_adaptation_phase() {
  local slice_id="$1"
  local attempt prompt_file log_file plan_validate_log slices_validate_log

  ui_set_phase "adapt"
  ui_append_event "adaptation started for ${slice_id}"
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

Steering queue:
${STEERING_CONTEXT:-<none>}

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

  FAIL_REASON="adaptation_contract_failed"
  fail_code "$EXIT_CONTRACT_FAILED" "adaptation failed after 3 attempts for ${slice_id}"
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
  "stagnationCount": 0,
  "lastFailureReason": "",
  "lastFailureClass": "none",
  "lastFailureSignature": "",
  "lastValidatorStatus": "",
  "lastExitCode": 0,
  "createdAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "updatedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
EOF
)"
}

handle_steer() {
  local plan_id="$1"
  local message="$2"
  local project_dir="$3"

  if [[ -z "$plan_id" || -z "$message" ]]; then
    fail_code "$EXIT_USAGE" "usage: ralphd.sh steer <plan_id> \"message\" [--project-dir /abs/project]"
  fi

  [[ "$project_dir" = /* ]] || project_dir="$(cd "$project_dir" && pwd)"
  [[ -d "$project_dir" ]] || fail_code "$EXIT_USAGE" "project dir not found: $project_dir"

  local state_dir="$project_dir/.ralphd/$plan_id/state"
  local run_json="$state_dir/run.json"
  local steering_file="$state_dir/STEERING.md"

  [[ -f "$run_json" ]] || fail_code "$EXIT_USAGE" "plan id not found or not initialized: $plan_id"

  local phase
  phase="$(jq -r '.phase // ""' "$run_json")"
  if [[ "$phase" == "done" || "$phase" == "failed" ]]; then
    fail_code "$EXIT_USAGE" "plan id is not active (phase=$phase): $plan_id"
  fi

  mkdir -p "$state_dir"
  printf '%s\n' "$message" >>"$steering_file"
  log "Queued steering for ${plan_id}: ${message}"
  exit 0
}

on_exit() {
  ui_cleanup
  if [[ -n "${LOCK_DIR:-}" ]]; then
    rmdir "$LOCK_DIR" 2>/dev/null || true
  fi
}

on_interrupt() {
  ui_append_event "interrupt received; stopping"
  exit 130
}

PROJECT_DIR=""
PLAN_INPUT=""

if [[ "${1:-}" == "steer" ]]; then
  shift
  STEER_PLAN_ID="${1:-}"
  STEER_MESSAGE="${2:-}"
  shift 2 || true
  STEER_PROJECT_DIR="$(pwd)"
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --project-dir)
        STEER_PROJECT_DIR="$2"
        shift 2
        ;;
      *)
        fail_code "$EXIT_USAGE" "unknown arg for steer: $1"
        ;;
    esac
  done
  handle_steer "$STEER_PLAN_ID" "$STEER_MESSAGE" "$STEER_PROJECT_DIR"
fi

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
    --sandbox)
      SANDBOX_MODE=true
      shift
      ;;
    --plain)
      UI_ENABLED=false
      shift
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
PLAN_ABS_PATH="$(cd "$(dirname "$PLAN_PATH")" && pwd)/$(basename "$PLAN_PATH")"
PLAN_HASH="$(printf '%s\n' "$PLAN_ABS_PATH" | shasum -a 256 | cut -c1-10)"
PLAN_ID="${PLAN_SLUG}--${PLAN_HASH}"

STATE_DIR="$PROJECT_DIR/.ralphd/$PLAN_ID/state"
LOG_DIR="$STATE_DIR/logs"
RUN_JSON="$STATE_DIR/run.json"
SLICES_PATH="$STATE_DIR/slices.json"
STEERING_FILE="$STATE_DIR/STEERING.md"
LOCK_DIR="$STATE_DIR/.lock"
EVENT_FILE="$STATE_DIR/events.log"
STEERING_CONTEXT=""

mkdir -p "$LOG_DIR" "$STATE_DIR/prompts"
touch "$STEERING_FILE"
touch "$EVENT_FILE"
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  fail_code "$EXIT_STATE_LOCKED" "state lock exists: $LOCK_DIR"
fi
trap on_exit EXIT
trap on_interrupt INT TERM

ui_init
if [[ "$UI_ENABLED" == "true" ]]; then
  ui_append_event "interactive dashboard enabled"
else
  log "UI disabled (--plain or non-interactive terminal)"
fi

log "Plan ID: $PLAN_ID"

if [[ "$SANDBOX_MODE" == "true" ]] && ! command -v docker >/dev/null 2>&1; then
  fail_code "$EXIT_USAGE" "--sandbox requires docker installed"
fi

if ! bun run "$SCRIPT_DIR/tools/validate.ts" validate-plan --plan "$PLAN_PATH" >/dev/null; then
  fail_code "$EXIT_CONTRACT_FAILED" "plan contract validation failed"
fi
init_or_resume_state

phase="$(state_get '.phase')"
if [[ "$phase" == "setup" ]]; then
  STEERING_CONTEXT="$(consume_steering_instructions)"
  run_setup_phase
fi

while true; do
  ui_tick
  local_slice="$(next_slice_id || true)"
  if [[ -z "$local_slice" ]]; then
    state_set '.phase = "done" | .lastExitCode = 0 | .updatedAt = (now | todate)'
    ui_set_phase "done"
    ui_append_event "all slices complete"
    ui_tick
    log "All slices complete"
    exit "$EXIT_COMPLETE"
  fi

  current_slice="$(state_get '.currentSliceId')"
  if [[ "$current_slice" != "$local_slice" ]]; then
    state_set --arg sid "$local_slice" '.currentSliceId = $sid | .attemptInSlice = 0 | .stagnationCount = 0 | .lastFailureReason = "" | .lastFailureClass = "none" | .lastFailureSignature = "" | .lastValidatorStatus = "" | .phase = "loop" | .updatedAt = (now | todate)'
  fi

  attempt="$(state_get '.attemptInSlice')"
  attempt=$((attempt + 1))
  state_set --argjson n "$attempt" '.attemptInSlice = $n | .updatedAt = (now | todate)'
  ui_set_phase "loop"
  ui_reset_gates
  ui_append_event "attempt ${attempt} started for ${local_slice}"

  if (( attempt > MAX_ATTEMPTS_PER_SLICE )); then
    state_set '.phase = "failed" | .lastFailureReason = "slice_max_attempts_exceeded" | .updatedAt = (now | todate)'
    fail_code "$EXIT_SLICE_MAX_ATTEMPTS" "slice ${local_slice} exceeded ${MAX_ATTEMPTS_PER_SLICE} attempts"
  fi

  STEERING_CONTEXT="$(consume_steering_instructions)"
  progress_score=0

  mark_slice_status "$local_slice" "in_progress"
  run_execute_phase "$local_slice" "$attempt"

  FAIL_REASON=""
  if ! run_llm_validate_phase "$local_slice" "$attempt"; then
    failure_reason="$FAIL_REASON"
    ui_set_gate deterministic skipped
    ui_set_gate review skipped
    ui_set_gate counterexample skipped
    handle_slice_failure "$local_slice" "$attempt" "$failure_reason" "$progress_score"
    continue
  fi
  progress_score=$((progress_score + 1))
  state_set '.lastValidatorStatus = "PASS" | .updatedAt = (now | todate)'

  FAIL_REASON=""
  if ! run_deterministic_validation_phase "$local_slice" "$attempt"; then
    failure_reason="$FAIL_REASON"
    ui_set_gate review skipped
    ui_set_gate counterexample skipped
    handle_slice_failure "$local_slice" "$attempt" "$failure_reason" "$progress_score"
    continue
  fi
  progress_score=$((progress_score + 1))

  FAIL_REASON=""
  if ! run_code_review_gate "$local_slice" "$attempt"; then
    failure_reason="$FAIL_REASON"
    ui_set_gate counterexample skipped
    if [[ "$failure_reason" == code_review_no_candidate_files* || "$failure_reason" == code_review_missing_slice_commit* ]]; then
      fail_code "$EXIT_REVIEW_SCOPE_FAILED" "$failure_reason"
    fi
    handle_slice_failure "$local_slice" "$attempt" "$failure_reason" "$progress_score"
    continue
  fi
  progress_score=$((progress_score + 1))

  FAIL_REASON=""
  if ! run_counterexample_gate "$local_slice" "$attempt"; then
    failure_reason="$FAIL_REASON"
    handle_slice_failure "$local_slice" "$attempt" "$failure_reason" "$progress_score"
    continue
  fi
  progress_score=$((progress_score + 1))

  mark_slice_status "$local_slice" "passed"
  update_slice_runtime "$local_slice" "none" "" "$attempt" 0 "$progress_score" "passed"
  auto_commit_slice "$local_slice" "$(slice_field "$local_slice" title)"
  ui_append_event "slice ${local_slice} passed and committed"
  require_clean_git "after slice completion"

  STEERING_CONTEXT="$(consume_steering_instructions)"
  run_adaptation_phase "$local_slice"
  git -C "$PROJECT_DIR" add -A
  if ! git -C "$PROJECT_DIR" diff --cached --quiet; then
    git -C "$PROJECT_DIR" commit -m "slice(${local_slice}): adaptation"
  fi
  require_clean_git "after adaptation"
  ui_append_event "adaptation commit complete for ${local_slice}"
  state_set '.attemptInSlice = 0 | .stagnationCount = 0 | .lastFailureReason = "" | .lastFailureClass = "none" | .lastFailureSignature = "" | .updatedAt = (now | todate)'
done
