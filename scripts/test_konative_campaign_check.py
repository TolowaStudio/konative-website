#!/usr/bin/env python3
"""Acceptance tests for scripts/twenty/konative_campaign_check.py (KON-56)."""

from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
import unittest
from io import StringIO
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent
_SPEC = importlib.util.spec_from_file_location(
    "konative_campaign_check",
    ROOT / "twenty" / "konative_campaign_check.py",
)
assert _SPEC and _SPEC.loader
_MOD = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_MOD)


class KonativeCampaignCheckTests(unittest.TestCase):
    def test_resolve_token_prefers_env(self) -> None:
        with patch.dict(os.environ, {"TWENTY_API_TOKEN": "env-token"}, clear=False):
            self.assertEqual(_MOD.resolve_token(), "env-token")

    def test_resolve_token_uses_motion_secret(self) -> None:
        env = {k: v for k, v in os.environ.items() if k != "TWENTY_API_TOKEN"}
        with patch.dict(os.environ, env, clear=True):
            proc = subprocess.CompletedProcess(args=[], returncode=0, stdout="phase-token\n", stderr="")
            with patch.object(_MOD.subprocess, "run", return_value=proc) as run:
                self.assertEqual(_MOD.resolve_token(), "phase-token")
                self.assertTrue(any("motion-secret" in str(c) for c in run.call_args.args[0]))

    def test_company_has_linked_people_handles_null_people(self) -> None:
        self.assertFalse(_MOD.company_has_linked_people({"id": "c1", "people": None}))
        self.assertFalse(_MOD.company_has_linked_people({"id": "c2", "people": {"edges": []}}))
        self.assertTrue(
            _MOD.company_has_linked_people({"id": "c3", "people": {"edges": [{"node": {"id": "p1"}}]}}),
        )

    def test_build_summary_matches_prime_segment_counts(self) -> None:
        companies = [{"id": f"c{i}", "people": {"edges": [{"node": {"id": "p"}}]}} for i in range(207)]
        companies.extend({"id": f"empty{i}", "people": None} for i in range(21))
        people = [{"emails": {"primaryEmail": f"u{i}@tribe.test"}} for i in range(925)]
        summary = _MOD.build_summary(companies, 228, people, 925, token_source="test")
        self.assertTrue(summary["ok"])
        self.assertEqual(summary["companies_with_people"], 207)
        self.assertEqual(summary["people_with_primary_email"], 925)

    def test_main_exit_zero_when_counts_match(self) -> None:
        companies = [{"id": f"c{i}", "people": {"edges": [{"node": {}}]}} for i in range(207)]
        companies.extend({"id": f"e{i}", "people": None} for i in range(21))
        people = [{"emails": {"primaryEmail": f"u{i}@x.test"}} for i in range(925)]
        with patch.dict(os.environ, {"TWENTY_API_TOKEN": "tok"}, clear=False):
            with patch.object(_MOD, "resolve_token", return_value="tok"):
                with patch.object(
                    _MOD,
                    "page_query",
                    side_effect=[(companies, 228), (people, 925)],
                ):
                    buf = StringIO()
                    with patch.object(sys, "stdout", buf):
                        code = _MOD.main()
        self.assertEqual(code, 0)
        payload = json.loads(buf.getvalue())
        self.assertTrue(payload["ok"])

    def test_main_exit_three_on_drift(self) -> None:
        with patch.object(_MOD, "resolve_token", return_value="tok"):
            with patch.object(_MOD, "page_query", side_effect=[([], 0), ([], 0)]):
                self.assertEqual(_MOD.main(), 3)


if __name__ == "__main__":
    unittest.main()