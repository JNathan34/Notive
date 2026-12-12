#!/usr/bin/env bash
# Print only timing, state and exit codes for the disposable test project.
# Commands, application logs and probe output may contain private data.
set -euo pipefail
project="${1:?Pass the isolated test project name}"
[[ "$project" == notive-test-* || "$project" == notive-hosted-* ]] || exit 2
while IFS= read -r cid; do
  [[ -n "$cid" ]] || continue
  docker inspect --format 'Vault state {{.State.Status}} restart count {{.RestartCount}} OOM {{.State.OOMKilled}} exit {{.State.ExitCode}} since {{.State.StartedAt}}
{{with .State.Health}}Readiness {{.Status}} consecutive failures {{.FailingStreak}}
{{range .Log}}Probe exit {{.ExitCode}} from {{.Start}} to {{.End}}
{{end}}{{end}}' "$cid"
done < <(docker ps --all --quiet --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=vault')
