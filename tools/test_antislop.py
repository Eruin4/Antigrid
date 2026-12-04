#!/usr/bin/env python3
"""Offline fixtures and CLI contracts for the JavaScript scanner."""
import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).parent))
import antislop

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / 'test' / 'antislop-fixtures'
CONFIG = antislop.load_config()


class CheckerTests(unittest.TestCase):
    def test_one_positive_fixture_for_every_rule(self):
        for rule in CONFIG['rules']:
            with self.subTest(rule=rule):
                file = FIXTURES / (rule + '.js.txt')
                findings = antislop.analyze(file.read_text(), file.name, CONFIG)
                self.assertIn(rule, [item['rule'] for item in findings])

    def test_clean_fixtures(self):
        for file in FIXTURES.glob('clean-*.js.txt'):
            with self.subTest(file=file.name):
                self.assertEqual(antislop.analyze(file.read_text(), file.name, CONFIG), [])

    def test_secret_output_never_contains_source_or_value(self):
        fake = 'fake-test-credential-123456'
        source = "const apiToken = '" + fake + "';\n"
        findings = antislop.analyze(source, 'fake.js', CONFIG)
        self.assertEqual(findings, [dict(file='fake.js', line=1, rule='hardcoded-secret',
                                       severity='error', message='kind=credential-assignment')])
        self.assertNotIn(fake, json.dumps(findings))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'fake.js'
            path.write_text(source)
            for options in ([], ['--json']):
                result = self.cli(path, *options)
                self.assertEqual(result.returncode, 1)
                self.assertNotIn(fake, result.stdout + result.stderr)

    def cli(self, path, *args):
        return subprocess.run([sys.executable, str(ROOT / 'tools' / 'antislop.py'),
                               str(path), *args], text=True, capture_output=True)

    def test_warning_exit_zero_and_json_line_numbers(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'warning.mjs'
            path.write_text('\n// Step 1: load\nconst value = 1;\n')
            result = self.cli(path, '--json')
            self.assertEqual(result.returncode, 0)
            self.assertEqual([(x['line'], x['rule'], x['severity']) for x in json.loads(result.stdout)],
                             [(2, 'step-comment', 'warning')])
            self.assertEqual(self.cli(path).stdout, 'warning.mjs:2:step-comment:Numbered step comment\n')

    def test_missing_path_is_operational_error(self):
        self.assertEqual(self.cli(FIXTURES / 'missing.js').returncode, 2)

    def test_config_can_tune_patterns_and_severity(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'source.js'
            path.write_text('// custom filler\n')
            config = copy.deepcopy(CONFIG)
            config['rules']['step-comment']['pattern'] = '^custom filler$'
            config['rules']['step-comment']['severity'] = 'error'
            data = Path(directory) / 'rules.json'
            data.write_text(json.dumps(config))
            self.assertEqual(self.cli(path, '--config', str(data)).returncode, 1)

    def test_exclusions_generated_and_symlinks(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'node_modules').mkdir()
            (root / 'node_modules' / 'vendor.js').write_text('// TODO: fixture\n')
            (root / 'generated.js').write_text('// @generated\n// TODO: fixture\n')
            (root / 'external.js').symlink_to(FIXTURES / 'stub-body.js.txt')
            self.assertEqual(antislop.scan(root, CONFIG), [])
            (root / 'bad.cjs').write_text('// TODO: fixture\n')
            self.assertEqual(len(antislop.scan(root, CONFIG)), 1)

    def test_ignore_only_comments_and_adjacent_lines(self):
        source = 'const text = "antislop: ignore";\n// TODO: pending\n'
        self.assertEqual(len(antislop.analyze(source, 'fake.js', CONFIG)), 1)
        source = '// TODO: fake; antislop: ignore -- fixture\n// FIXME: still pending\n'
        self.assertEqual(len(antislop.analyze(source, 'fake.js', CONFIG)), 0)
        source = 'const value = 1; // antislop: ignore -- this line only\n// TODO: pending\n'
        self.assertEqual(len(antislop.analyze(source, 'fake.js', CONFIG)), 1)

    def test_catch_forms_and_default_callbacks(self):
        for source, rule in [
            ('try { run(); } catch (error) { /* why */ }', 'empty-catch'),
            ('work().catch(error => {});', 'empty-catch'),
            ('work().catch(function (error) { return null; });', 'silent-fallback'),
            ('work().then(result => result, () => false);', 'silent-fallback'),
            ("request.on('error', () => resolve(false));", 'silent-fallback'),
            ('try { run(); } catch { resolve(false); }', 'silent-fallback'),
            ('try { run(); } catch { return "fallback"; }', 'silent-fallback'),
        ]:
            with self.subTest(source=source):
                self.assertIn(rule, [x['rule'] for x in antislop.analyze(source, 'fake.js', CONFIG)])

    def test_empty_and_scaffolding_stubs(self):
        for source in ('function read() {}', 'class Source { read() {} }',
                       'const read = () => {};', 'function read() { return {}; }',
                       'function read() { return []; }', 'function read() { return null; }'):
            with self.subTest(source=source):
                self.assertIn('stub-body', [x['rule'] for x in antislop.analyze(source, 'fake.js', CONFIG)])

    def test_secret_kinds_with_fake_data(self):
        for source, kind in [
            ('const sample = "ghp_' + 'FAKE' * 10 + '";', 'service-token'),
            ('const sample = "-----BEGIN PRIVATE KEY-----fake";', 'private-key'),
            ('const sample = "https://fake-user:fake-pass@example.invalid/";', 'credential-url'),
        ]:
            with self.subTest(kind=kind):
                findings = antislop.analyze(source, 'fake.js', CONFIG)
                self.assertEqual([x['message'] for x in findings], ['kind=' + kind])

    def test_generated_marker_in_literal_does_not_hide_findings(self):
        source = 'const text = `\n// @generated\n`;\n// TODO: pending\n'
        self.assertEqual([x['rule'] for x in antislop.analyze(source, 'fake.js', CONFIG)], ['todo-marker'])

    def test_nested_control_flow_is_not_unreachable(self):
        source = 'function f(value) { if (value) { return 1; } return 2; }\n'
        self.assertEqual(antislop.analyze(source, 'fake.js', CONFIG), [])

    def test_unreachable_after_unconditional_return(self):
        source = 'function f() { return 1; work(); }\n'
        self.assertIn('dead-code', [x['rule'] for x in antislop.analyze(source, 'fake.js', CONFIG)])


if __name__ == '__main__':
    unittest.main()
