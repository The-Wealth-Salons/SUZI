#!/bin/sh
# Explicit failure-only path; never discovered by npm test.
set -eu
echo 'FAIL: intentional verification canary (exit 1)' >&2
exit 1
