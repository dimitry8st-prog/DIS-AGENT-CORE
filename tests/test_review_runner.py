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
    def run_blocked(self, platform, **docker_response):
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
        calls = docker_run.call_args_list
        self.assertEqual(calls[0].args[0], ('docker', 'info', '--format', '{{.OSType}}'))
        env = calls[0].kwargs['env']
        self.assertNotIn('DOCKER_CONTEXT', env)
        return report, env['DOCKER_HOST'], calls

    def test_windows_targets_local_desktop_and_requires_linux_containers(self):
        response = subprocess.CompletedProcess(['docker', 'info'], 0, stdout='windows\n', stderr='')
        report, endpoint, calls = self.run_blocked('win32', return_value=response)

        self.assertEqual(len(calls), 1)
        self.assertEqual(endpoint, 'npipe:////./pipe/docker_engine')
        self.assertIn('requires Linux containers', report['error'])

    def test_linux_reports_missing_docker_without_trying_to_read_logs(self):
        report, endpoint, calls = self.run_blocked('linux', side_effect=FileNotFoundError('docker'))

        self.assertEqual(len(calls), 1)
        self.assertEqual(endpoint, 'unix:///var/run/docker.sock')
        self.assertIn('Cannot reach local Docker', report['error'])

    def test_pulls_missing_n8n_before_version_check_and_reuses_cached_postgres(self):
        respond = subprocess.CompletedProcess
        responses = [
            respond([], 0, stdout='linux\n', stderr=''),
            respond([], 1, stdout='', stderr='No such image'),
            respond([], 0, stdout=None, stderr=''),
            respond([], 0, stdout='sha256:cached\n', stderr=''),
            respond([], 0, stdout='unexpected version\n', stderr=''),
        ]
        report, _, calls = self.run_blocked('win32', side_effect=responses)

        inspect = ('docker', 'image', 'inspect', '--format', '{{.Id}}')
        self.assertEqual([call.args[0] for call in calls[1:]], [
            (*inspect, runner.IMAGE),
            ('docker', 'pull', runner.IMAGE),
            (*inspect, runner.POSTGRES_IMAGE),
            ('docker', 'run', '--pull=never', '--rm', runner.IMAGE, '--version'),
        ])
        self.assertIsNone(calls[2].kwargs['timeout'])
        self.assertIsNone(calls[2].kwargs['stdout'])
        self.assertIn('unexpected n8n version', report['error'])

    def test_image_download_error_is_reported_before_creating_containers(self):
        respond = subprocess.CompletedProcess
        responses = [
            respond([], 0, stdout='linux\n', stderr=''),
            respond([], 1, stdout='', stderr='No such image'),
            respond([], 1, stdout=None, stderr='registry connection refused'),
        ]
        report, _, calls = self.run_blocked('linux', side_effect=responses)

        self.assertEqual(len(calls), 3)
        self.assertEqual(calls[-1].args[0], ('docker', 'pull', runner.IMAGE))
        self.assertIn(f'Cannot download Docker image {runner.IMAGE}', report['error'])
        self.assertIn('registry connection refused', report['error'])
