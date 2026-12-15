#!/usr/bin/env python3
"""
Konative Twenty tribal BROADBAND segment counts (KON-56).

Repoints off deprecated GSM gcloud reads to Phase Production via motion-secret.

  ~/workspace/twenty/konative_campaign_check.py  # optional symlink to this file
  python3 scripts/twenty/konative_campaign_check.py
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

TWENTY_SECRET_CANDIDATES = [
    os.environ.get("TWENTY_TOKEN_SECRET", "").strip(),
    "motion-twenty-crm-api-token",
    "MOTION-TWENTY-CRM-API-TOKEN",
]
BASE_URL = os.environ.get("TWENTY_API_URL", "https://crm.tolowastudio.com").rstrip("/")

PEOPLE_QUERY = """
query KonativeTribalBroadbandPeople($after: String) {
  people(first: 100, after: $after, filter: { company: { tribalCategory: { eq: BROADBAND } } }) {
    totalCount
    pageInfo { hasNextPage endCursor }
    edges { node { id emails { primaryEmail } company { id } } }
  }
}
"""

COMPANIES_QUERY = """
query KonativeTribalBroadbandCompanies($after: String) {
  companies(first: 100, after: $after, filter: { tribalCategory: { eq: BROADBAND } }) {
    totalCount
    pageInfo { hasNextPage endCursor }
    edges { node { id people { edges { node { id } } } } }
  }
}
"""


def resolve_token() -> str:
    token = (os.environ.get("TWENTY_API_TOKEN") or "").strip()
    if token:
        return token
    names = [n for n in TWENTY_SECRET_CANDIDATES if n]
    seen: set[str] = set()
    for secret in names:
        if secret in seen:
            continue
        seen.add(secret)
        cmd = [
            "motion-secret",
            "run",
            secret,
            "TWENTY_API_TOKEN",
            "--",
            "node",
            "-e",
            'process.stdout.write(process.env.TWENTY_API_TOKEN||"")',
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
        token = (proc.stdout or "").strip()
        if proc.returncode == 0 and token:
            return token
    raise RuntimeError("Could not read Twenty token via motion-secret candidates")


def graphql(token: str, query: str, variables: dict | None = None) -> dict:
    body = json.dumps({"query": query, "variables": variables or {}}).encode()
    req = urllib.request.Request(
        f"{BASE_URL}/graphql",
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            payload = json.loads(res.read().decode())
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"Twenty GraphQL HTTP {exc.code}") from exc
    if payload.get("errors"):
        raise RuntimeError(json.dumps(payload["errors"])[:500])
    return payload["data"]


def page_query(token: str, query: str, root: str) -> tuple[list[dict], int]:
    after = None
    rows: list[dict] = []
    total = 0
    while True:
        data = graphql(token, query, {"after": after})
        block = data[root]
        total = block.get("totalCount", total)
        rows.extend(edge["node"] for edge in block.get("edges", []))
        if not block.get("pageInfo", {}).get("hasNextPage"):
            break
        after = block["pageInfo"]["endCursor"]
        time.sleep(0.7)
    return rows, total


def company_has_linked_people(company: dict) -> bool:
    edges = (company.get("people") or {}).get("edges") or []
    return len(edges) > 0


def build_summary(
    companies: list[dict],
    companies_total: int,
    people: list[dict],
    people_total: int,
    *,
    token_source: str,
) -> dict:
    with_people = sum(1 for c in companies if company_has_linked_people(c))
    with_email = sum(1 for p in people if (p.get("emails") or {}).get("primaryEmail"))
    summary = {
        "companies_total": companies_total,
        "companies_with_people": with_people,
        "companies_without_people": companies_total - with_people,
        "people_total": people_total,
        "people_with_primary_email": with_email,
        "expected": {"companies": 228, "companies_with_people": 207, "people_with_email": 925},
        "token_source": token_source,
    }
    summary["ok"] = (
        summary["companies_total"] == 228
        and summary["companies_with_people"] == 207
        and summary["people_with_primary_email"] == 925
    )
    return summary


def main() -> int:
    token = resolve_token()
    companies, companies_total = page_query(token, COMPANIES_QUERY, "companies")
    people, people_total = page_query(token, PEOPLE_QUERY, "people")
    token_source = "TWENTY_API_TOKEN" if os.environ.get("TWENTY_API_TOKEN") else "motion-secret"
    summary = build_summary(
        companies,
        companies_total,
        people,
        people_total,
        token_source=token_source,
    )
    print(json.dumps(summary, indent=2))
    return 0 if summary["ok"] else 3


if __name__ == "__main__":
    sys.exit(main())