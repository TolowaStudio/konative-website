"""KON-53: the SES suppression sync (ops/contabo-ventures). No network, no secrets."""
import contextlib
import importlib.util
import io
import json
import os
import pathlib
import re
import subprocess
import unittest
import urllib.parse
from unittest import mock

SOURCE = os.environ.get("KON53_SOURCE") or (
    pathlib.Path(__file__).resolve().parents[1]
    / "ops/contabo-ventures/konative-ses-suppression-sync.py")
spec = importlib.util.spec_from_file_location("sync", SOURCE)
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)

RATE_LIMITED = subprocess.CalledProcessError(1, "phase")


class PhaseRead(unittest.TestCase):
    def read(self, results):
        with mock.patch.object(sync.subprocess, "check_output", side_effect=results) as run, \
             mock.patch("time.sleep"), contextlib.redirect_stderr(io.StringIO()):
            return sync.phase_secret("NAME"), run.call_count

    def test_retries_after_a_rate_limit(self):
        self.assertEqual(self.read([RATE_LIMITED, '{"value": "v"}']), ("v", 2))

    def test_retries_an_unreadable_reply(self):
        self.assertEqual(self.read(["Error: busy", '{"value": "v"}']), ("v", 2))

    def test_gives_up_after_three_tries(self):
        with mock.patch.object(sync.subprocess, "check_output",
                               side_effect=[RATE_LIMITED] * 3) as run, \
             mock.patch("time.sleep") as sleep, contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(subprocess.CalledProcessError):
                sync.phase_secret("NAME")
        self.assertEqual(run.call_count, 3)
        self.assertEqual(sleep.call_args_list, [mock.call(20), mock.call(60)])


class SuppressionList(unittest.TestCase):
    def test_reads_every_page(self):
        pages = [{"SuppressedDestinationSummaries": [{"EmailAddress": "a@example.test"}],
                  "NextToken": "t+/="},
                 {"SuppressedDestinationSummaries": [{"EmailAddress": "b@example.test"}]}]
        replies = [io.BytesIO(json.dumps(page).encode()) for page in pages]
        with mock.patch.object(sync.urllib.request, "urlopen", side_effect=replies) as urlopen:
            found = sync.ses_get_suppressed("KEYID", "not-a-real-secret")
        self.assertEqual(found, ["a@example.test", "b@example.test"])
        first, second = [call.args[0] for call in urlopen.call_args_list]
        base = "https://email.us-east-2.amazonaws.com/v2/email/suppression/addresses?"
        self.assertEqual(first.full_url, base + "PageSize=100")
        self.assertEqual(second.full_url, base + "NextToken=t%2B%2F%3D&PageSize=100")
        self.assertIn("Credential=KEYID/", second.get_header("Authorization"))
        self.assertNotIn("not-a-real-secret", second.full_url + str(second.headers))


class Secrets(unittest.TestCase):
    def test_reads_the_three_phase_names(self):
        values = {"AWS-MUSE-SES-ACCESS-KEY-ID": "id",
                  "AWS-MUSE-SES-SECRET-ACCESS-KEY": "key",
                  "LISTMONK-API-USER": '{"username": "u", "password": "p"}'}
        with mock.patch.object(sync, "phase_secret", side_effect=values.__getitem__) as read, \
             mock.patch.object(sync, "ses_get_suppressed", return_value=[]) as ses, \
             contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(sync.main(), 0)
        self.assertEqual([call.args[0] for call in read.call_args_list], list(values))
        ses.assert_called_once_with("id", "key")


class Match(unittest.TestCase):
    def run_sync(self, suppressed, stored):
        puts, self.queries = [], []

        def listmonk(method, path, auth, body=None):
            if method == "PUT":
                puts.append(body["ids"])
                return 200, {}
            query = urllib.parse.unquote(path.split("query=", 1)[1])
            self.queries.append(query)
            column, literal = re.fullmatch(r"(.+?) = '(.*)'", query).groups()
            wanted = literal.replace("''", "'")
            value = stored.lower() if column.startswith("lower(") else stored
            hits = [{"id": 7, "status": "enabled"}] if value == wanted else []
            return 200, {"data": {"results": hits}}

        secret = '{"username": "u", "password": "p"}'
        output = io.StringIO()
        with mock.patch.object(sync, "phase_secret", return_value=secret), \
             mock.patch.object(sync, "ses_get_suppressed", return_value=[suppressed]), \
             mock.patch.object(sync, "listmonk", side_effect=listmonk), \
             contextlib.redirect_stdout(output), \
             contextlib.redirect_stderr(output):
            code = sync.main()
        self.assertNotIn(suppressed.lower(), output.getvalue().lower())
        return code, puts

    def test_capitals_in_ses_still_match(self):
        self.assertEqual(self.run_sync("Some.One@Example.test", "some.one@example.test"), (0, [[7]]))

    def test_quote_in_address_is_escaped(self):
        self.assertEqual(self.run_sync("o'neil@example.test", "o'neil@example.test"), (0, [[7]]))
        self.assertEqual(self.queries, ["lower(subscribers.email) = 'o''neil@example.test'"])


if __name__ == "__main__":
    unittest.main()
