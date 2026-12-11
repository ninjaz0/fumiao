#!/bin/sh
set -eu

for model in "$(dirname "$0")"/*.smt2; do
  result=$(z3 "$model")
  if [ "$result" != unsat ]; then
    printf '%s returned %s\n' "$model" "$result" >&2
    exit 1
  fi
  printf '%s  %s\n' "$result" "$model"
done
