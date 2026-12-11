#!/bin/sh
exec python3 "$(dirname "$0")/../../verification/invariants/prove.py"
