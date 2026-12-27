"""write_text_atomic: nie eine halbe index.html, auch bei gesperrter Datei (Windows)."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from scripts import fetch_untis as fu


class TestWriteTextAtomic(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.path = Path(d.name) / "index.html"
        self.path.write_text("alt", encoding="utf-8")

    def _assert_written(self):
        self.assertEqual(self.path.read_text(encoding="utf-8"), "neü")
        self.assertEqual(list(self.path.parent.iterdir()), [self.path])

    def test_replaces_and_leaves_no_temp(self):
        fu.write_text_atomic(self.path, "neü")
        self._assert_written()

    def test_locked_file_falls_back_to_direct_write(self):
        with mock.patch.object(fu.os, "replace", side_effect=PermissionError), \
             mock.patch.object(fu.time_mod, "sleep"):
            fu.write_text_atomic(self.path, "neü")
        self._assert_written()


if __name__ == "__main__":
    unittest.main()
