"""KON-53: the SES suppression sync (ops/contabo-ventures). No network, no secrets.

Credential-shaped values are made up at run time.
"""
import contextlib
import importlib.util
import io
import json
import os
import pathlib
import secrets
import subprocess
import unittest
import urllib.error
import urllib.parse
from unittest import mock

OPS = pathlib.Path(__file__).resolve().parents[1] / "ops/contabo-ventures"
NAME = "konative-ses-suppression-sync"
SOURCE = os.environ.get("KON53_SOURCE") or OPS / f"{NAME}.py"
spec = importlib.util.spec_from_file_location("sync", SOURCE)
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)

SES_URL = "https://email.us-east-2.amazonaws.com/v2/email/suppression/addresses?"
LISTMONK_URL = "http://127.0.0.1:9000/api/subscribers"


def made_up():
    return secrets.token_hex(8)


class Reply(io.BytesIO):
    status = 200

    def __init__(self, body):
        super().__init__(json.dumps(body).encode())


class PhaseRead(unittest.TestCase):
    def read(self, results):
        errors = io.StringIO()
        with mock.patch.object(sync.subprocess, "check_output", side_effect=results) as run, \
             mock.patch("time.sleep") as sleep, contextlib.redirect_stderr(errors):
            try:
                value = sync.phase_secret("SOME-NAME")
            except subprocess.CalledProcessError:
                value = None
        command = [os.path.expanduser("~/.local/bin/with-phase-token"), "phase", "secrets",
                   "get", "SOME-NAME", "--app", "shop", "--env", "Production", "--path", ""]
        for call in run.call_args_list:
            self.assertEqual(call, mock.call(command, text=True, timeout=60))
        return value, run.call_count, [call.args[0] for call in sleep.call_args_list]

    def test_reads_through_the_wrapper(self):
        value = made_up()
        self.assertEqual(self.read([json.dumps([{"value": value}])]), (value, 1, []))

    def test_retries_after_a_rate_limit(self):
        value = made_up()
        limited = subprocess.CalledProcessError(1, "phase")
        self.assertEqual(self.read([limited, json.dumps({"value": value})]), (value, 2, [20]))

    def test_retries_an_unreadable_reply(self):
        value = made_up()
        self.assertEqual(self.read(["Error: busy", json.dumps({"value": value})]),
                         (value, 2, [20]))

    def test_gives_up_after_three_tries(self):
        limited = subprocess.CalledProcessError(1, "phase")
        self.assertEqual(self.read([limited] * 3), (None, 3, [20, 60]))


class SuppressionList(unittest.TestCase):
    def test_reads_every_page(self):
        key_id, key = made_up(), made_up()
        replies = [Reply({"SuppressedDestinationSummaries": [{"EmailAddress": "a@example.test"}],
                          "NextToken": "t+/="}),
                   Reply({"SuppressedDestinationSummaries": [{"EmailAddress": "b@example.test"}]})]
        with mock.patch.object(sync.urllib.request, "urlopen", side_effect=replies) as urlopen:
            found = sync.ses_get_suppressed(key_id, key)
        self.assertEqual(found, ["a@example.test", "b@example.test"])
        first, second = [call.args[0] for call in urlopen.call_args_list]
        self.assertEqual(first.full_url, SES_URL + "PageSize=100")
        self.assertEqual(second.full_url, SES_URL + "NextToken=t%2B%2F%3D&PageSize=100")
        self.assertEqual(second.get_method(), "GET")
        authorization = second.get_header("Authorization")
        self.assertIn(f"Credential={key_id}/", authorization)
        self.assertIn("/us-east-2/ses/aws4_request", authorization)
        self.assertNotIn(key, second.full_url + str(second.headers))


class Job(unittest.TestCase):
    """main() end to end against a fake SES and a fake listmonk."""

    def run_job(self, suppressed, stored, status="enabled", fail_put=False):
        user, password = made_up(), made_up()
        values = {"AWS-MUSE-SES-ACCESS-KEY-ID": made_up(),
                  "AWS-MUSE-SES-SECRET-ACCESS-KEY": made_up(),
                  "LISTMONK-API-USER": json.dumps({"username": user, "password": password})}
        calls, names = [], []

        def phase(name):
            names.append(name)
            return values[name]

        def urlopen(request, timeout):
            if request.full_url.startswith(SES_URL):
                return Reply({"SuppressedDestinationSummaries": [{"EmailAddress": suppressed}]})
            self.assertEqual(request.get_header("Authorization"), f"token {user}:{password}")
            method, url = request.get_method(), request.full_url
            if method == "PUT":
                calls.append((method, url, json.loads(request.data)))
                if fail_put:
                    raise urllib.error.URLError(suppressed)
                return Reply({})
            base, query = url.split("&query=", 1)
            query = urllib.parse.unquote(query)
            calls.append((method, base, query))
            # What Postgres does: lower() folds the stored side, '' is one quote.
            column, literal = query.split(" = ", 1)
            value = stored.lower() if column == "lower(subscribers.email)" else stored
            hit = value == literal[1:-1].replace("''", "'")
            return Reply({"data": {"results": [{"id": 7, "status": status}] if hit else []}})

        output, errors = io.StringIO(), io.StringIO()
        with mock.patch.object(sync, "phase_secret", side_effect=phase), \
             mock.patch.object(sync.urllib.request, "urlopen", side_effect=urlopen), \
             contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            code = sync.main()
        self.assertEqual(names, list(values))
        self.assertNotIn(suppressed.lower(), (output.getvalue() + errors.getvalue()).lower())
        return code, calls, output.getvalue(), errors.getvalue()

    def counts(self, matched, blocklisted, already, errors):
        return (f"{NAME} suppressed=1 matched={matched} blocklisted={blocklisted} "
                f"already_blocklisted={already} errors={errors}\n")

    def search(self, literal):
        return ("GET", LISTMONK_URL + "?per_page=all", f"lower(subscribers.email) = '{literal}'")

    PUT = ("PUT", LISTMONK_URL + "/blocklist", {"ids": [7]})

    def test_blocklists_a_match_held_in_another_case(self):
        code, calls, output, _ = self.run_job("Some.One@Example.test", "some.one@example.test")
        self.assertEqual(code, 0)
        self.assertEqual(calls, [self.search("some.one@example.test"), self.PUT])
        self.assertEqual(output, self.counts(1, 1, 0, 0))

    def test_leaves_a_blocklisted_subscriber_alone(self):
        code, calls, output, _ = self.run_job("a@example.test", "a@example.test", "blocklisted")
        self.assertEqual((code, calls), (0, [self.search("a@example.test")]))
        self.assertEqual(output, self.counts(1, 0, 1, 0))

    def test_skips_an_address_listmonk_does_not_hold(self):
        code, calls, output, _ = self.run_job("a@example.test", "b@example.test")
        self.assertEqual((code, len(calls)), (0, 1))
        self.assertEqual(output, self.counts(0, 0, 0, 0))

    def test_escapes_a_quote(self):
        code, calls, _, _ = self.run_job("o'neil@example.test", "o'neil@example.test")
        self.assertEqual(calls, [self.search("o''neil@example.test"), self.PUT])
        self.assertEqual(code, 0)

    def test_a_failed_blocklist_exits_1_and_logs_the_type_only(self):
        code, _, output, errors = self.run_job("a@example.test", "a@example.test", fail_put=True)
        self.assertEqual(code, 1)
        self.assertEqual(output, self.counts(1, 0, 0, 1))
        self.assertEqual(errors, "error: URLError\n")


class Units(unittest.TestCase):
    def settings(self, suffix):
        text = (OPS / f"{NAME}.{suffix}").read_text()
        return [line for line in text.splitlines() if "=" in line and not line.startswith("#")]

    def test_timer_is_hourly_and_persistent(self):
        settings = self.settings("timer")
        self.assertEqual([s for s in settings if s.startswith("OnCalendar=")],
                         ["OnCalendar=*-*-* *:17:00"])
        self.assertIn("Persistent=true", settings)
        self.assertIn("WantedBy=timers.target", settings)

    def test_service_runs_the_script_with_room_for_retries(self):
        settings = self.settings("service")
        for wanted in ("Type=oneshot", "User=jerameyjames", "TimeoutStartSec=15min",
                       f"ExecStart=/usr/bin/python3 /usr/local/lib/tolowa/{NAME}.py"):
            self.assertIn(wanted, settings)


if __name__ == "__main__":
    unittest.main()
