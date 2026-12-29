#!/usr/bin/env python3
"""KON-53: feed SES account suppression list into Konative listmonk hourly.

For each SES suppressed destination (us-east-2), find the listmonk
subscriber with that email and blocklist it. Logs counts only, never
addresses. Credentials are fetched from Phase at run time; nothing is
stored in the repo, the unit file, or on disk.
Rollback: systemctl disable --now konative-ses-suppression-sync.timer
"""
import hashlib, hmac, json, os, subprocess, sys, time, urllib.parse, urllib.request
from datetime import datetime, timezone

REGION = "us-east-2"
SES_HOST = f"email.{REGION}.amazonaws.com"
LISTMONK_BASE = "http://127.0.0.1:9000"
WITH_PHASE_TOKEN = os.path.expanduser("~/.local/bin/with-phase-token")
# Phase rate limits have failed a whole run (2026-12-29 04:00 PT). Wait, then try again.
PHASE_RETRY_WAITS = (20, 60)

def phase_secret(name):
    command = [WITH_PHASE_TOKEN, "phase", "secrets", "get", name,
               "--app", "shop", "--env", "Production", "--path", ""]
    def read():
        d = json.loads(subprocess.check_output(command, text=True, timeout=60))
        return (d[0] if isinstance(d, list) else d)["value"].strip()
    for wait in PHASE_RETRY_WAITS:
        try:
            return read()
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired,
                ValueError, KeyError):
            # The type only: the reply could hold a secret.
            print(f"phase read failed, retrying in {wait}s", file=sys.stderr)
            time.sleep(wait)
    return read()

def ses_get_suppressed(key_id, secret):
    addresses, token = [], None
    while True:
        params = {"PageSize": "100"}
        if token:
            params["NextToken"] = token
        query = urllib.parse.urlencode(sorted(params.items()))
        path = "/v2/email/suppression/addresses"
        now = datetime.now(timezone.utc)
        amz_date = now.strftime("%Y%m%dT%H%M%SZ")
        date_stamp = now.strftime("%Y%m%d")
        payload_hash = hashlib.sha256(b"").hexdigest()
        canonical = "\n".join([
            "GET", path, query,
            f"host:{SES_HOST}\nx-amz-date:{amz_date}\n",
            "host;x-amz-date", payload_hash])
        scope = f"{date_stamp}/{REGION}/ses/aws4_request"
        to_sign = "\n".join([
            "AWS4-HMAC-SHA256", amz_date, scope,
            hashlib.sha256(canonical.encode()).hexdigest()])
        def sign(key, msg):
            return hmac.new(key, msg.encode(), hashlib.sha256).digest()
        k = sign(("AWS4" + secret).encode(), date_stamp)
        k = sign(k, REGION); k = sign(k, "ses"); k = sign(k, "aws4_request")
        signature = hmac.new(k, to_sign.encode(), hashlib.sha256).hexdigest()
        auth = (f"AWS4-HMAC-SHA256 Credential={key_id}/{scope}, "
                f"SignedHeaders=host;x-amz-date, Signature={signature}")
        req = urllib.request.Request(
            f"https://{SES_HOST}{path}?{query}", method="GET",
            headers={"Authorization": auth, "X-Amz-Date": amz_date})
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = json.loads(resp.read().decode())
        for item in body.get("SuppressedDestinationSummaries", []):
            addresses.append(item["EmailAddress"])
        token = body.get("NextToken")
        if not token:
            return addresses

def listmonk(method, path, auth_header, body=None):
    req = urllib.request.Request(
        LISTMONK_BASE + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": auth_header,
                 "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw = resp.read().decode()
        return resp.status, json.loads(raw) if raw else {}

def main():
    key_id = phase_secret("AWS-MUSE-SES-ACCESS-KEY-ID")
    secret = phase_secret("AWS-MUSE-SES-SECRET-ACCESS-KEY")
    cred = json.loads(phase_secret("LISTMONK-API-USER"))
    auth_header = f"token {cred['username']}:{cred['password']}"

    suppressed = ses_get_suppressed(key_id, secret)
    matched = blocklisted = already = errors = 0
    for email in suppressed:
        try:
            # listmonk stores addresses in lower case; SES can hold capitals.
            literal = email.lower().replace("'", "''")
            q = urllib.parse.quote(f"lower(subscribers.email) = '{literal}'")
            _, found = listmonk(
                "GET", f"/api/subscribers?per_page=all&query={q}", auth_header)
            results = found.get("data", {}).get("results", [])
            if not results:
                continue
            matched += 1
            ids = [r["id"] for r in results if r.get("status") != "blocklisted"]
            already += len(results) - len(ids)
            if ids:
                listmonk("PUT", "/api/subscribers/blocklist",
                         auth_header, {"ids": ids})
                blocklisted += len(ids)
        except Exception as exc:  # count, never log the address
            errors += 1
            print(f"error: {type(exc).__name__}", file=sys.stderr)
    print(f"konative-ses-suppression-sync suppressed={len(suppressed)} "
          f"matched={matched} blocklisted={blocklisted} "
          f"already_blocklisted={already} errors={errors}")
    return 1 if errors else 0

if __name__ == "__main__":
    sys.exit(main())
