import io
import json
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import run_review_e2e as runner


class ReviewRunnerPreflightTests(unittest.TestCase):
    def run_blocked_preflight(self, platform, **docker_response):
        remote_docker = {'DOCKER_HOST': 'tcp://remote.example:2376', 'DOCKER_CONTEXT': 'remote'}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with (
                patch.object(runner, 'ROOT', root),
                patch.object(runner.sys, 'platform', platform),
                patch.dict(runner.os.environ, remote_docker),
                patch.object(runner.subprocess, 'run', **docker_response) as docker_run,
                redirect_stdout(io.StringIO()),
            ):
                self.assertEqual(runner.main(), 1)
            report = json.loads((root / '.local' / 'review-e2e-results.json').read_text(encoding='utf-8'))

        self.assertEqual(report['status'], 'BLOCKED')
        self.assertEqual(report['phases'], [])
        self.assertEqual(docker_run.call_count, 1)
        self.assertEqual(docker_run.call_args.args[0], ('docker', 'info', '--format', '{{.OSType}}'))
        env = docker_run.call_args.kwargs['env']
        self.assertNotIn('DOCKER_CONTEXT', env)
        return report, env['DOCKER_HOST']

    def test_windows_targets_local_desktop_and_requires_linux_containers(self):
        response = subprocess.CompletedProcess(['docker', 'info'], 0, stdout='windows\n', stderr='')
        report, endpoint = self.run_blocked_preflight('win32', return_value=response)

        self.assertEqual(endpoint, 'npipe:////./pipe/docker_engine')
        self.assertIn('requires Linux containers', report['error'])

    def test_linux_reports_missing_docker_without_trying_to_read_logs(self):
        report, endpoint = self.run_blocked_preflight('linux', side_effect=FileNotFoundError('docker'))

        self.assertEqual(endpoint, 'unix:///var/run/docker.sock')
        self.assertIn('Cannot reach local Docker', report['error'])
