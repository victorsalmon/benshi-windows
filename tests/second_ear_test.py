"""Exercise the packaged block decoder without loading model weights."""
import runpy
import unittest
from unittest.mock import Mock

import numpy as np

ear = runpy.run_path('second-ear.py')
hear = ear['hear']
state = hear.__globals__


class BlockTests(unittest.TestCase):
    def setUp(self):
        state['samples'] = np.full(16000 * 10, 0.1, dtype=np.float32)
        state['decode'] = self.decode = Mock()

    def test_near_limit_without_loop(self):
        self.decode.side_effect = [('partial', ear['TOKEN_LIMIT'] - 3), ('first', 3), ('last', 3)]
        rows = hear(16000, 80000)
        self.assertEqual([r['text'] for r in rows], ['first', 'last'])
        self.assertEqual(rows[0]['start'], 1000)
        self.assertEqual(rows[0]['end'], rows[1]['start'])
        self.assertEqual(rows[1]['end'], 5000)

    def test_short_loop_below_limit(self):
        self.decode.side_effect = [('Go, go! ' * 10, 40), ('', 0), ('やめろ', 4)]
        self.assertEqual([r['text'] for r in hear(0, 64000)], ['', 'やめろ'])

    def test_persistent_loop_stops_and_marks_uncertain_blocks(self):
        self.decode.return_value = ('ループ' * 10, 30)
        rows = hear(0, 160000)
        self.assertLessEqual(self.decode.call_count, 7)
        self.assertTrue(all(r['text'] == '' and r['warning'] for r in rows))
        self.assertEqual(sum(r['end'] - r['start'] for r in rows), 10000)

    def test_natural_repetition_is_unchanged(self):
        self.decode.return_value = ('いや、いや、違う', 9)
        self.assertEqual(hear(0, 32000), [dict(start=0, end=2000, text='いや、いや、違う')])
        self.decode.assert_called_once()

    def test_silent_retry_remains_bounded(self):
        self.decode.return_value = ('', 0)
        self.assertEqual(len(hear(0, 144000)), 2)
        self.assertEqual(self.decode.call_count, 3)


if __name__ == '__main__':
    unittest.main()
