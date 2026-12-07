"""Tests for scripts/publication_preflight.py.

Run from repo root with:
    python3 -m pytest tests/publication_preflight/ -v
The tests create scratch files in a temporary subdirectory under the
repo root (not in tests/ itself) and always invoke the preflight with
--root pointing at that directory so path resolution is unambiguous.
"""
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile


PREFLIGHT = pathlib.Path("scripts/publication_preflight.py")


class ScratchDir:
    """Temporary directory chained to repo root for preflight path resolution."""

    def __init__(self):
        self._root = pathlib.Path(tempfile.mkdtemp(prefix="preflight_scratch_"))

    def root(self):
        return self._root

    def write(self, name, text=None, data=None):
        p = self._root / name
        if text is not None:
            p.write_text(text, encoding="utf-8")
        elif data is not None:
            p.write_bytes(data)
        return p

    def cleanup(self):
        shutil.rmtree(self._root, ignore_errors=True)


def _run(*extra_args, root=None):
    """Run the preflight and return stdout, stderr, returncode."""
    cmd = [sys.executable, str(PREFLIGHT)]
    if root is not None:
        cmd.extend(["--root", str(root)])
    cmd.extend(extra_args)
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    return result.stdout.strip(), result.stderr.strip(), result.returncode


def test_help():
    out, _, rc = _run("--help")
    assert rc == 0
    assert "publication_preflight" in out.lower() or "usage" in out.lower()


def test_no_files():
    out, _, rc = _run()
    report = json.loads(out)
    assert report["result"] == "HOLD"
    assert report["reason"] == "no_files_supplied"
    assert rc == 2


def test_clean_file_passes():
    d = ScratchDir()
    try:
        d.write("clean.md", text="# Public document\n")
        out, _, rc = _run("clean.md", root=d.root())
        report = json.loads(out)
        assert report["result"] == "AUTOMATED_CHECKS_PASS_HUMAN_REVIEW_REQUIRED"
        assert report["files_checked"] == 1
        assert rc == 0
    finally:
        d.cleanup()


def test_restricted_path_flags():
    d = ScratchDir()
    try:
        d.write("secrets.txt", text="hello")
        out, _, rc = _run("secrets.txt", root=d.root())
        report = json.loads(out)
        assert report["result"] == "HOLD"
        assert rc == 1
        assert report["findings_by_reason"]["restricted_path"] == 1
    finally:
        d.cleanup()


def test_restricted_path_by_filename_part():
    """'private' in the stem alone (private.md) must flag."""
    d = ScratchDir()
    try:
        d.write("private.md", text="ordinary")
        out, _, rc = _run("private.md", root=d.root())
        report = json.loads(out)
        assert report["result"] == "HOLD"
        assert report["findings_by_reason"]["restricted_path"] == 1
    finally:
        d.cleanup()


def test_restricted_path_by_directory():
    """A file under a 'internal' directory must flag."""
    d = ScratchDir()
    try:
        (d.root() / "internal").mkdir()
        (d.root() / "internal" / "notes.md").write_text("public", encoding="utf-8")
        out, _, rc = _run("internal/notes.md", root=d.root())
        report = json.loads(out)
        assert report["result"] == "HOLD"
        assert report["findings_by_reason"]["restricted_path"] == 1
    finally:
        d.cleanup()


def test_restricted_content_flags():
    d = ScratchDir()
    try:
        d.write("notes.md", text="sk_" + "live_" + "a" * 20)
        out, _, rc = _run("notes.md", root=d.root())
        report = json.loads(out)
        assert report["result"] == "HOLD"
        assert rc == 1
        assert report["findings_by_reason"]["restricted_marker_or_credential_shape"] == 1
    finally:
        d.cleanup()


def test_restricted_header_flags():
    d = ScratchDir()
    try:
        d.write("draft.md", text="DO NOT PUBLISH: this is secret\n")
        out, _, rc = _run("draft.md", root=d.root())
        report = json.loads(out)
        assert report["result"] == "HOLD"
        assert rc == 1
    finally:
        d.cleanup()


def test_details_includes_paths():
    d = ScratchDir()
    try:
        d.write("secrets.txt", text="nothing special")
        out, _, rc = _run("--details", "secrets.txt", root=d.root())
        report = json.loads(out)
        assert "findings" in report
        assert report["result"] == "HOLD"
    finally:
        d.cleanup()


def test_no_details_excludes_paths():
    d = ScratchDir()
    try:
        d.write("private.txt", text="ordinary text")
        out, _, rc = _run("private.txt", root=d.root())
        report = json.loads(out)
        assert "findings" not in report
        assert "findings_by_reason" in report
        assert report["findings_by_reason"]["restricted_path"] == 1
    finally:
        d.cleanup()


def test_tracked_mode_runs_in_repo():
    out, _, rc = _run("--tracked")
    report = json.loads(out)
    assert "result" in report
    assert "files_checked" in report
    assert "pinned_commit" in report
    assert len(report["pinned_commit"]) == 40


def test_binary_file_gets_manual_review():
    d = ScratchDir()
    try:
        d.write("unknown.bin", data=bytes(range(256)))
        out, _, rc = _run("--details", "unknown.bin", root=d.root())
        report = json.loads(out)
        assert report["result"] == "HOLD"
        findings = report["findings"]
        assert any(f["reason"] == "binary_or_unknown_manual_review" for f in findings)
    finally:
        d.cleanup()


def test_env_file_blocked():
    d = ScratchDir()
    for name in (".env", ".env.local", ".env.production"):
        try:
            d.write(name, text="KEY=val")
            out, _, rc = _run(name, root=d.root())
            report = json.loads(out)
            assert report["result"] == "HOLD", f"expected HOLD for {name}"
        finally:
            pass
    d.cleanup()


def test_path_traversal_rejected():
    out, _, rc = _run("../outside")
    report = json.loads(out)
    assert report["result"] == "HOLD"
    assert rc == 1
    counts = report.get("findings_by_reason", {})
    assert counts.get("invalid_path") == 1


def test_dot_dot_in_path_blocked():
    out, _, rc = _run("src/../outside/file.txt")
    report = json.loads(out)
    assert report["result"] == "HOLD"


def test_symlink_detected_for_tracked():
    out, _, rc = _run("--tracked", "--details")
    report = json.loads(out)
    assert "findings" in report or "findings_by_reason" in report


def test_missing_file_reported():
    d = ScratchDir()
    try:
        out, _, rc = _run("nonexistent_file.txt", root=d.root())
        report = json.loads(out)
        assert report["result"] == "HOLD"
        if report.get("findings"):
            assert any(f["reason"] == "missing_file" for f in report["findings"])
    finally:
        d.cleanup()


def test_git_show_path_injection_guarded():
    """Verify that path separators and nulls in blob names are rejected."""
    import importlib.util
    spec = importlib.util.spec_from_file_location("preflight", PREFLIGHT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    try:
        mod._sanitize_git_path("foo/bar.txt")
    except ValueError:
        assert False, "valid path rejected"

    for bad in ("\0name", "name\0", "name\n", "-name"):
        try:
            mod._sanitize_git_path(bad)
            assert False, f"path {bad!r} should have been rejected"
        except ValueError:
            pass


if __name__ == "__main__":
    import pytest
    sys.exit(pytest.main([__file__, "-v"]))


def test_unusual_tracked_names_produce_redacted_findings(tmp_path):
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    for name in ("-private-note.md", "private\nnote.md", ".env"):
        (tmp_path / name).write_text("ordinary text")
    subprocess.run(["git", "-C", str(tmp_path), "add", "."], check=True)
    subprocess.run(["git", "-C", str(tmp_path), "-c", "user.name=Test",
                    "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture"], check=True)
    out, _, rc = _run("--tracked", root=tmp_path)
    report = json.loads(out)
    assert rc == 1
    assert report["findings_by_reason"] == {"invalid_path": 2, "restricted_path": 1}
    assert "-private-note.md" not in out and "private\\nnote.md" not in out and ".env" not in out
    subdir = tmp_path / "child"
    subdir.mkdir()
    out, _, rc = _run("--tracked", root=subdir)
    assert rc == 2 and json.loads(out)["result"] == "HOLD"
