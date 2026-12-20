"""Check the isolation pipeline with synthetic audio and stub weights."""
import runpy
import unittest
from unittest.mock import patch

import numpy as np
import onnxruntime as ort

module = runpy.run_path('separate.py')
windows = module['windows']
split = module['split_voices']


class SeparationTests(unittest.TestCase):
    def test_context_and_alignment(self):
        spans = list(windows(16000 * 28))
        self.assertEqual(spans[0][0], 0)
        self.assertEqual(spans[-1][1], 16000 * 28)
        for (_, end), (start, _) in zip(spans, spans[1:]):
            self.assertEqual(end - start, 24000)
        self.assertLessEqual(max(b-a for a, b in spans), 80000)

    @patch.object(ort, 'InferenceSession')
    def test_split_and_unpad(self, session):
        def synthetic(_, feed):
            mix = feed['mix']
            self.assertEqual(mix.shape[1] % 2048, 8)
            return [np.stack([mix * .7, mix * .3], axis=1)]
        session.return_value.run.side_effect = synthetic
        samples = np.full(80001, .1, np.float32)
        from pathlib import Path
        rows = list(split(Path('.'), 1, samples))
        self.assertEqual([r[2] for r in rows], ['vocal', 'voice1', 'voice2'] * 2)
        self.assertTrue(all(len(x) == hi-lo for lo, hi, _, x in rows))
        self.assertEqual(list(split(Path('.'), 1, samples*0)), [])


if __name__ == '__main__':
    unittest.main()
