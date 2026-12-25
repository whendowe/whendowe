#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Makes the key that test builds of the app are signed with (DESIGN §10 rc74, *Test builds update by
# themselves*), and gives it to GitHub, where only main can use it. Run once, by the repository's
# owner: a new key means installing the test app anew on every phone.
#
#   sh mobile/scripts/test-key.sh whendowe/whendowe ~/whendowe-app-test-key
#
# The folder it makes holds the key and its password. Keep a copy of it somewhere else, and never in
# a repository. Needs openssl, and gh signed in as somebody who can change the repository's settings.
set -eu
umask 077

repo=${1:?which repository, as owner/name}
dir=${2:?a new folder for the key}
name=app-test

[ ! -e "$dir" ] || { echo "$dir is there already: not making another key" >&2; exit 1; }
top=$(git rev-parse --show-toplevel 2>/dev/null || true)
mkdir -p "$dir"
dir=$(cd "$dir" && pwd)
if [ -n "$top" ]; then
  case "$dir/" in
    "$top"/*) rmdir "$dir"; echo "Not inside the repository: choose another folder" >&2; exit 1 ;;
  esac
fi

# Nothing secret on a command line or on the screen: files, standard input and the environment.
KEY_PASSWORD=$(openssl rand -hex 24)
export KEY_PASSWORD
printf '%s\n' "$KEY_PASSWORD" > "$dir/password.txt"
openssl req -x509 -newkey rsa:4096 -sha256 -days 10950 -subj "/CN=WhenDoWe Test" \
  -passout env:KEY_PASSWORD -keyout "$dir/key.pem" -out "$dir/certificate.pem" 2>/dev/null
openssl pkcs12 -export -name "$name" -inkey "$dir/key.pem" -in "$dir/certificate.pem" \
  -passin env:KEY_PASSWORD -passout env:KEY_PASSWORD -out "$dir/$name.p12"
rm "$dir/key.pem"

# An environment that jobs on main alone may use.
printf '%s' '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}' |
  gh api -X PUT "repos/$repo/environments/$name" --input - > /dev/null
if ! gh api "repos/$repo/environments/$name/deployment-branch-policies" \
  --jq '.branch_policies[].name' | grep -qx main; then
  gh api -X POST "repos/$repo/environments/$name/deployment-branch-policies" -f name=main > /dev/null
fi
base64 < "$dir/$name.p12" | gh secret set APP_TEST_KEY -R "$repo" --env "$name"
printf '%s' "$KEY_PASSWORD" | gh secret set APP_TEST_KEY_PASSWORD -R "$repo" --env "$name"

echo "Made in $dir. Keep a copy of that folder somewhere else."
echo "The certificate, which is not a secret:"
openssl x509 -in "$dir/certificate.pem" -noout -fingerprint -sha256
