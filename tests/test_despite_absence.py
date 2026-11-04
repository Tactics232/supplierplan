"""Tests für „Aufsicht trotz Absenz" (ADR 0006).

Macht eine abwesende Lehrkraft ihre eigene Gangaufsicht trotzdem, legt Untis keinen
Vertretungs-Eintrag an (getSubstitutions kennt sie nicht). Erkannt wird sie über
weekly/data: reguläre BREAKSUPERVISION im Abwesenheitsfenster oder direkt davor.
Fixture = echter Tag 04.11.2026: FiB abwesend 8:00–11:50 mit eigener Aufsicht 7:45
(muss erscheinen), FiL abwesend 8:00–11:50 mit Aufsicht 11:50 (danach → nicht).
"""
import importlib.util
import json
import os
import unittest

_HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_spec = importlib.util.spec_from_file_location("fu", os.path.join(_HERE, "scripts", "fetch_untis.py"))
fu = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(fu)

with open(os.path.join(_HERE, "tests", "fixtures", "absences", "despite_20261104.json"),
          encoding="utf-8") as f:
    FIX = json.load(f)

WINDOWS = {e["elementName"]: e["absences"] for e in FIX["absentElements"]}
BREAKS = fu.build_break_lookup([{"timeUnits": FIX["timegrid"]}])


def bs(start, end, state="BREAKSUPERVISION", rooms=("H 1",)):
    return {"startTime": start, "endTime": end, "cellState": state, "rooms": list(rooms)}


def win(start, end, typ="FROM_TO"):
    return {"type": typ, "startTime": start, "endTime": end}


class Detection(unittest.TestCase):
    def test_directly_before_window(self):
        self.assertEqual(len(fu.supervisions_despite_absence([bs(745, 800)], [win(800, 1150)])), 1)

    def test_inside_window(self):
        self.assertEqual(len(fu.supervisions_despite_absence([bs(1050, 1100)], [win(800, 1150)])), 1)

    def test_directly_after_window_not_counted(self):
        self.assertEqual(fu.supervisions_despite_absence([bs(1150, 1200)], [win(800, 1150)]), [])

    def test_earlier_break_not_counted(self):
        # 8:50 endet 8:55, Abwesenheit ab 10:00 → nicht „direkt davor"
        self.assertEqual(fu.supervisions_despite_absence([bs(850, 855)], [win(1000, 1725, "FROM")]), [])

    def test_substituted_supervision_ignored(self):
        # vertretene Aufsicht steht schon in getSubstitutions
        self.assertEqual(fu.supervisions_despite_absence(
            [bs(1050, 1100, "SUBSTITUTION")], [win(800, 1150)]), [])

    def test_lessons_ignored(self):
        self.assertEqual(fu.supervisions_despite_absence(
            [bs(800, 850, "STANDARD")], [win(800, 1150)]), [])

    def test_all_day(self):
        self.assertEqual(len(fu.supervisions_despite_absence(
            [bs(745, 800), bs(1345, 1350)], [win(700, 1725, "ALL_DAY")])), 2)

    def test_no_windows(self):
        self.assertEqual(fu.supervisions_despite_absence([bs(745, 800)], []), [])


class RealDay(unittest.TestCase):
    def test_20261104_only_fib(self):
        found = {n: fu.supervisions_despite_absence(FIX["periods"][n], WINDOWS[n])
                 for n in WINDOWS}
        hits = {n: [p["startTime"] for p in ps] for n, ps in found.items() if ps}
        self.assertEqual(hits, {"FiB": [745]})


class Rows(unittest.TestCase):
    def test_row_shape(self):
        rows = fu.despite_absence_rows("FiB", [bs(745, 800)], BREAKS, "today")
        self.assertEqual(len(rows), 1)
        r = rows[0]
        self.assertEqual((r["kuerzel"], r["std"], r["fach"], r["art"], r["raum"]),
                         ("FiB", "0/1", "Aufsicht", "despite", "H 1"))
        self.assertEqual((r["sort_key"], r["end_time"], r["day"]), (745, 800, "today"))
        self.assertEqual(r["org_kuerzel"], "")

    def test_no_room(self):
        rows = fu.despite_absence_rows("FiB", [bs(745, 800, rooms=())], BREAKS, "today")
        self.assertEqual(rows[0]["raum"], "—")

    def test_rendered_badge_and_escaping(self):
        settings = fu.DisplaySettings.from_config({})
        r = fu.despite_absence_rows("<x>", [bs(745, 800, rooms=("<r>",))], BREAKS, "today")[0]
        html = fu.render_row(r, settings)
        self.assertIn("Trotz Abs.", html)
        self.assertIn('class="s-pause', html)
        self.assertNotIn("<x>", html)
        self.assertNotIn("<r>", html)


class FakeUntis:
    def __init__(self, periods):
        self.periods, self.calls = periods, []

    def get_element_periods(self, element_type, element_id, date_obj):
        self.calls.append((element_type, element_id))
        return self.periods.get(element_id, [])


class Fetch(unittest.TestCase):
    def setUp(self):
        fu.configure_skip_teachers("Z Entfall")

    def test_fetch_real_day(self):
        names = sorted(FIX["periods"])
        ids = {n: i + 1 for i, n in enumerate(names)}
        untis = FakeUntis({ids[n]: FIX["periods"][n] for n in names})
        rows = fu.fetch_despite_absence_rows(untis, FIX["absentElements"], ids, None, BREAKS, "today")
        self.assertEqual([(r["kuerzel"], r["std"], r["raum"]) for r in rows], [("FiB", "0/1", "H 1")])
        self.assertTrue(all(t == 2 for t, _ in untis.calls))

    def test_skips_classes_pseudo_and_unknown(self):
        untis = FakeUntis({1: [bs(745, 800)]})
        elements = [
            {"elementType": 1, "elementName": "2A", "absences": [win(700, 1725)]},
            {"elementType": 2, "elementName": "Z Entfall", "absences": [win(700, 1725)]},
            {"elementType": 2, "elementName": "Unbekannt", "absences": [win(700, 1725)]},
        ]
        rows = fu.fetch_despite_absence_rows(untis, elements, {"Z Entfall": 1}, None, BREAKS, "today")
        self.assertEqual(rows, [])
        self.assertEqual(untis.calls, [])


class ConfigFlag(unittest.TestCase):
    def test_default_on(self):
        for v in (None, "", "true", "quatsch"):
            self.assertTrue(fu.parse_supervision_despite_absence(v))

    def test_off(self):
        self.assertFalse(fu.parse_supervision_despite_absence("false"))
        self.assertFalse(fu.parse_supervision_despite_absence(" FALSE "))


if __name__ == "__main__":
    unittest.main()
